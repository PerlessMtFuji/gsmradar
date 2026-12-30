// Sprawdza, czy node_modules to dokładnie paczki z package-lock.json: inaczej audyt dotyczy innych wersji niż te w programie.
// Użycie: npm run dist (robi to na początku).
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** `lock` and `installed` are the `packages` of the two lock files; `electron` is the version of the downloaded program. */
export function moduleProblems({ lock, installed, electron }) {
  const problems = [];
  for (const [path, { version, optional }] of Object.entries(lock)) {
    if (path === '') continue;
    const there = installed[path];
    // npm leaves out the optional packages meant for other systems.
    if (!there && !optional) problems.push(`${path}: brak, powinna być ${version}`);
    else if (there && there.version !== version) problems.push(`${path}: jest ${there.version}, powinna być ${version}`);
  }
  for (const path of Object.keys(installed)) if (path !== '' && !lock[path]) problems.push(`${path}: nie ma jej w package-lock.json`);
  const wanted = lock['node_modules/electron']?.version;
  // Not downloaded yet: Electron downloads the right one when first needed.
  if (electron !== null && electron !== wanted) problems.push(`program Electron: jest ${electron}, powinien być ${wanted}`);
  return problems;
}

function run() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const read = (file) => {
    try {
      return readFileSync(`${root}/${file}`, 'utf8');
    } catch {
      return null;
    }
  };
  const problems = moduleProblems({
    lock: JSON.parse(read('package-lock.json')).packages,
    installed: JSON.parse(read('node_modules/.package-lock.json') ?? '{"packages":{}}').packages,
    electron: read('node_modules/electron/dist/version')?.trim().replace(/^v/, '') ?? null,
  });
  if (problems.length === 0) return;
  console.error(`Nie buduję: node_modules nie zgadza się z package-lock.json. Uruchom: npm ci\n${problems.slice(0, 20).map((p) => `- ${p}`).join('\n')}`);
  process.exitCode = 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) run();
