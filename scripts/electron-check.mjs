// Sprawdza zachowanie okien na prawdziwym Electronie: udawane sklepy, jednorazowe profile, przełączniki jak w wydaniu.
// Użycie: npm run check:electron [-- scenariusz…]. Scenariusze są w src/main/securityScenarios.ts i securityWizard.ts.
import { FuseV1Options, FuseVersion, flipFuses } from '@electron/fuses';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LIMIT_MS = 60_000;
const MAX_PARALLEL = 4;
const MAX_STARTS = 5;
const UNLOCK_TRIES = 40;
/** The program's code for "start me again on the same profile" (src/main/securityCheck.ts). */
const EXIT_AGAIN = 75;
/** They tie a program to its app.asar, and the check runs the unpacked out/ folder. Nothing a page does depends on them. */
const PACKAGE_ONLY = new Set(['onlyLoadAppFromAsar', 'enableEmbeddedAsarIntegrityValidation']);

/** The release's `electronFuses` in the words of @electron/fuses. Throws on a name it does not know. */
export function checkFuses(electronFuses) {
  const config = { version: FuseVersion.V1 };
  for (const [name, on] of Object.entries(electronFuses)) {
    const option = FuseV1Options[name[0].toUpperCase() + name.slice(1)];
    if (option === undefined) throw new Error(`nieznany przełącznik „${name}” w build.electronFuses`);
    if (!PACKAGE_ONLY.has(name)) config[option] = on;
  }
  return config;
}

async function run(wanted) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const began = Date.now();
  // The real path: a short name (MEMEME~1) would not look like a folder below the temporary one.
  const temp = mkdtempSync(join(realpathSync.native(tmpdir()), 'gsmradar-check-'));
  const running = new Set();
  let expired = false;

  /** Ends the program together with its helper processes. */
  const kill = (child) => {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else child.kill('SIGKILL');
  };
  /** Now and then a helper process (graphics) outlives its program and holds the folder: ends whatever still runs from there. */
  const endLeftovers = () => {
    if (process.platform !== 'win32') return;
    const command = 'Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($env:CHECK_DIR) } | Stop-Process -Force';
    spawnSync('powershell.exe', ['-NoProfile', '-Command', command], { env: { ...process.env, CHECK_DIR: `${temp}\\` }, stdio: 'ignore', windowsHide: true });
  };
  const cleanUp = async () => {
    for (const child of running) kill(child);
    running.clear();
    // Files of a process that has just ended stay locked for a moment.
    for (let tries = 0; ; tries += 1) {
      try {
        return await rm(temp, { recursive: true, force: true });
      } catch (e) {
        if (tries === UNLOCK_TRIES) return console.error(`Nie usunięto ${temp}: ${e.message}`);
        if (tries === 1) endLeftovers();
        await new Promise((done) => setTimeout(done, 250));
      }
    }
  };
  const limit = setTimeout(() => {
    expired = true;
    for (const child of running) kill(child);
  }, LIMIT_MS);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      expired = true; // nothing more is started
      void cleanUp().then(() => process.exit(1));
    });
  }

  try {
    const { electronFuses } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).build;
    // Named electron.exe on purpose: any other name makes app.isPackaged true.
    const exe = join(temp, 'electron', process.platform === 'win32' ? 'electron.exe' : 'electron');
    cpSync(join(root, 'node_modules', 'electron', 'dist'), join(temp, 'electron'), { recursive: true });
    await flipFuses(exe, checkFuses(electronFuses));

    const env = { ...process.env };
    for (const name of ['ELECTRON_RENDERER_URL', 'ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS']) delete env[name];
    const launch = (name, profile, start) =>
      new Promise((done) => {
        if (expired) return done({ code: null, output: '' });
        // windowsHide would also hide the first window of the program, and the check needs visible ones.
        const child = spawn(exe, [root, '--security-check', name, profile, String(start)], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false });
        running.add(child);
        let output = '';
        child.stdout.setEncoding('utf8').on('data', (text) => (output += text));
        child.stderr.setEncoding('utf8').on('data', (text) => (output += text));
        child.on('error', (e) => (output += e.message));
        child.on('close', (code) => {
          running.delete(child);
          done({ code, output });
        });
      });

    const listed = await launch('--list', join(temp, 'profil-lista'), 1);
    const known = listed.output.split(/\r?\n/).filter((line) => /^[\w.-]+$/.test(line));
    if (listed.code !== 0 || known.length === 0) throw new Error(`program nie podał scenariuszy (kod ${listed.code}):\n${listed.output}`);
    const unknown = wanted.filter((name) => !known.includes(name));
    if (unknown.length > 0) throw new Error(`nie ma scenariusza: ${unknown.join(', ')}. Są: ${known.join(', ')}`);

    const queue = wanted.length > 0 ? [...new Set(wanted)] : [...known];
    let failed = 0;
    const worker = async () => {
      for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
        const from = Date.now();
        let start = 1;
        let result = await launch(name, join(temp, `profil-${name}`), start);
        while (result.code === EXIT_AGAIN && start < MAX_STARTS) result = await launch(name, join(temp, `profil-${name}`), ++start);
        if (result.code === 0) {
          console.log(`ok    ${name} (${((Date.now() - from) / 1000).toFixed(1)} s)`);
          continue;
        }
        failed += 1;
        const why = expired ? `przekroczono ${LIMIT_MS / 1000} s na całość` : `kod ${result.code}`;
        console.error(`BŁĄD  ${name}: ${why}\n${result.output.trim()}`);
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(MAX_PARALLEL, availableParallelism() - 1)) }, worker));
    console.log(failed === 0 ? `Wszystko przeszło w ${((Date.now() - began) / 1000).toFixed(1)} s.` : `Nie przeszło: ${failed}.`);
    if (failed > 0) process.exitCode = 1;
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  } finally {
    clearTimeout(limit);
    await cleanUp();
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await run(process.argv.slice(2));
