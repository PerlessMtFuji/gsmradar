// Sprawdza, czy z tego stanu projektu wolno zbudować wydanie. Użycie: npm run release (robi to na początku).
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { UPDATE_KEYS } from '../src/main/updateKeys.ts';

export function releaseProblems({ version, usageUrl, dirty, tag, keys }) {
  const problems = [];
  if (!usageUrl.startsWith('https://')) problems.push('USAGE_URL w src/main/usage.ts nie jest adresem https licznika');
  if (keys.length === 0) problems.push('w src/main/updateKeys.ts nie ma klucza do sprawdzania aktualizacji; utwórz go: npm run klucz');
  if (dirty) problems.push('w projekcie są niezacommitowane zmiany');
  if (!/^\d+\.\d+\.\d+$/.test(version)) problems.push(`wersja „${version}” w package.json nie ma postaci 1.2.3`);
  if (tag !== `v${version}`) problems.push(`bieżący commit nie ma tagu v${version}${tag ? ` (ma ${tag})` : ''}`);
  return problems;
}

function run() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const { version } = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));
  const usageUrl = /USAGE_URL: string = '([^']*)'/.exec(readFileSync(`${root}/src/main/usage.ts`, 'utf8'))?.[1] ?? '';
  const tags = git('tag', '--points-at', 'HEAD').split('\n').filter(Boolean);
  const tag = tags.find((t) => t === `v${version}`) ?? tags[0] ?? null;
  const problems = releaseProblems({ version, usageUrl, dirty: git('status', '--porcelain') !== '', tag, keys: UPDATE_KEYS });
  if (problems.length === 0) return;
  console.error(`Nie buduję wydania:\n${problems.map((p) => `- ${p}`).join('\n')}`);
  process.exitCode = 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) run();
