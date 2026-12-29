// Sprawdza zachowanie okien na prawdziwym Electronie: udawane sklepy, jednorazowe profile, przełączniki jak w wydaniu.
// Użycie: npm run check:electron [-- scenariusz…]. Scenariusze są w src/main/securityScenarios.ts i securityWizard.ts.
import { FuseV1Options, FuseVersion, flipFuses } from '@electron/fuses';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** For one group of scenarios; the groups run one after another. */
const LIMIT_MS = 60_000;
const GROUP_SIZE = 8;
const MAX_PARALLEL = 4;
const MAX_STARTS = 5;
const UNLOCK_TRIES = 40;
/** The program's code for "start me again on the same profile" (src/main/securityCheck.ts). */
const EXIT_AGAIN = 75;
/** A file it leaves in the profile before it kills itself to be started again. */
const CRASHED = 'proba-przerwana';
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

/** What `--list` wrote: name -> whether the first start is made as version 1.0.1, without cookie encryption. */
export function listedScenarios(output) {
  const lines = output.split(/\r?\n/).map((line) => /^([\w.-]+)( od-1\.0\.1)?$/.exec(line));
  return new Map(lines.filter(Boolean).map(([, name, from101]) => [name, from101 !== undefined]));
}

/** The folder `from` once more, as hard links; only the file `own` is not in it. */
function linkFolder(from, to, own) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.isDirectory()) linkFolder(join(from, entry.name), join(to, entry.name));
    else if (entry.name !== own) linkSync(join(from, entry.name), join(to, entry.name));
  }
}

/** The lines that hold an address: what the program writes may not say what was searched for, nor where. */
export const linesWithAddress = (output) => output.split(/\r?\n/).filter((line) => line.includes('://'));

const STEP = 'krok: ';
/** What a scenario wrote, without the steps it told about (src/main/securityCheck.ts), and the last of those. */
export function whereItStood(output) {
  const lines = output.split(/\r?\n/);
  const steps = lines.filter((line) => line.startsWith(STEP)).map((line) => line.slice(STEP.length));
  return { text: lines.filter((line) => !line.startsWith(STEP)).join('\n').trim(), at: steps.slice(-2).join(' → ') || 'przed startem' };
}

async function run(wanted) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const began = Date.now();
  // The real path: a short name (MEMEME~1) would not look like a folder below the temporary one.
  const temp = mkdtempSync(join(realpathSync.native(tmpdir()), 'gsmradar-check-'));
  const running = new Set();
  let expired = false;
  let stopped = false;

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
  const withinLimit = async (work) => {
    expired = false;
    const limit = setTimeout(() => {
      expired = true;
      for (const child of running) kill(child);
    }, LIMIT_MS);
    try {
      return await work();
    } finally {
      clearTimeout(limit);
    }
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => {
      stopped = true; // nothing more is started
      void cleanUp().then(() => process.exit(1));
    });
  }

  try {
    const { electronFuses } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).build;
    // Named electron.exe on purpose: any other name makes app.isPackaged true.
    const exe = join(temp, 'electron', process.platform === 'win32' ? 'electron.exe' : 'electron');
    // After a clean `npm ci` there is no program yet: the package downloads it when first asked for its path.
    const dist = dirname(createRequire(import.meta.url)('electron'));
    cpSync(dist, dirname(exe), { recursive: true });
    await flipFuses(exe, checkFuses(electronFuses));
    const exe101 = join(temp, 'electron-1.0.1', basename(exe));
    const make101 = async () => {
      linkFolder(dirname(exe), dirname(exe101), basename(exe));
      cpSync(join(dist, basename(exe)), exe101);
      await flipFuses(exe101, checkFuses({ ...electronFuses, enableCookieEncryption: false }));
    };

    const env = { ...process.env };
    for (const name of ['ELECTRON_RENDERER_URL', 'ELECTRON_RUN_AS_NODE', 'NODE_OPTIONS']) delete env[name];
    const launch = (name, profile, start, program = exe) =>
      new Promise((done) => {
        if (expired || stopped) return done({ code: null, output: '', errors: '' });
        // windowsHide would also hide the first window of the program, and the check needs visible ones.
        const child = spawn(program, [root, '--security-check', name, profile, String(start)], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false });
        running.add(child);
        let output = '';
        let errors = '';
        child.stdout.setEncoding('utf8').on('data', (text) => (output += text));
        child.stderr.setEncoding('utf8').on('data', (text) => {
          output += text;
          errors += text;
        });
        child.on('error', (e) => (output += e.message));
        child.on('close', (code) => {
          running.delete(child);
          done({ code, output, errors });
        });
      });

    const listed = await withinLimit(() => launch('--list', join(temp, 'profil-lista'), 1));
    const known = listedScenarios(listed.output);
    if (listed.code !== 0 || known.size === 0) throw new Error(`program nie podał scenariuszy (kod ${listed.code}):\n${listed.output}`);
    const unknown = wanted.filter((name) => !known.has(name));
    if (unknown.length > 0) throw new Error(`nie ma scenariusza: ${unknown.join(', ')}. Są: ${[...known.keys()].join(', ')}`);

    const names = wanted.length > 0 ? [...new Set(wanted)] : [...known.keys()];
    if (names.some((name) => known.get(name))) await make101();
    let failed = 0;
    const worker = async (queue) => {
      for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
        const from = Date.now();
        const profile = join(temp, `profil-${name}`);
        const wantsAgain = (code) => {
          if (!existsSync(join(profile, CRASHED))) return code === EXIT_AGAIN;
          rmSync(join(profile, CRASHED));
          return true;
        };
        let start = 1;
        let result = await launch(name, profile, start, known.get(name) ? exe101 : exe);
        const addresses = linesWithAddress(result.errors);
        while (wantsAgain(result.code) && start < MAX_STARTS) {
          result = await launch(name, profile, ++start);
          addresses.push(...linesWithAddress(result.errors));
        }
        if (result.code === 0 && addresses.length === 0) {
          console.log(`ok    ${name} (${((Date.now() - from) / 1000).toFixed(1)} s)`);
          continue;
        }
        failed += 1;
        const code = result.code === 0 ? 'adres na konsoli programu' : `kod ${result.code}`;
        const why = expired ? `przekroczono ${LIMIT_MS / 1000} s na grupę` : code;
        const { text, at } = whereItStood(result.output);
        console.error(`BŁĄD  ${name}: ${why}\nostatni krok (start ${start}): ${at}\n${text}`);
      }
    };
    const workers = Math.max(1, Math.min(MAX_PARALLEL, availableParallelism() - 1));
    const groups = Math.ceil(names.length / GROUP_SIZE);
    for (let at = 0; at < groups; at += 1) {
      const from = Date.now();
      const queue = names.slice(at * GROUP_SIZE, (at + 1) * GROUP_SIZE);
      await withinLimit(() => Promise.all(Array.from({ length: workers }, () => worker(queue))));
      if (groups > 1) console.log(`Grupa ${at + 1} z ${groups}: ${((Date.now() - from) / 1000).toFixed(1)} s.`);
    }
    console.log(failed === 0 ? `Wszystko przeszło w ${((Date.now() - began) / 1000).toFixed(1)} s.` : `Nie przeszło: ${failed}.`);
    if (failed > 0) process.exitCode = 1;
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  } finally {
    await cleanUp();
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) await run(process.argv.slice(2));
