// Wysyła zbudowane pliki z dist/ na GitHuba jako jeden szkic wydania. Użycie: npm run release (robi to na końcu).
// electron-builder umie to sam, ale wysyła pliki równolegle i potrafi założyć dwa niepełne szkice.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const draftFiles = (version) => [`GSMRadar-Setup-${version}.exe`, `GSMRadar-Setup-${version}.exe.blockmap`, 'latest.yml'];

export function draftProblems({ version, latest, exe, releases }) {
  const field = (name) => new RegExp(`^${name}: (.+)$`, 'm').exec(latest)?.[1].trim();
  if (releases.includes(`v${version}`)) return [`na GitHubie jest już wydanie albo szkic v${version}`];
  if (field('version') !== version || field('path') !== draftFiles(version)[0]) return [`dist/latest.yml nie opisuje wersji ${version}`];
  if (field('sha512') !== createHash('sha512').update(exe).digest('base64')) return ['instalator w dist/ nie jest tym, który opisuje latest.yml'];
  return [];
}

function run() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const pkg = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));
  const repo = `${pkg.build.publish.owner}/${pkg.build.publish.repo}`;
  const gh = (...args) => execFileSync('gh', args, { cwd: root, encoding: 'utf8' }).trim();
  const files = draftFiles(pkg.version);
  const missing = files.filter((f) => !existsSync(`${root}/dist/${f}`));
  if (missing.length > 0) throw new Error(`Nie wysyłam szkicu: brak w dist/: ${missing.join(', ')}`);
  const problems = draftProblems({
    version: pkg.version,
    latest: readFileSync(`${root}/dist/latest.yml`, 'utf8'),
    exe: readFileSync(`${root}/dist/${files[0]}`),
    releases: gh('api', '--paginate', `repos/${repo}/releases`, '--jq', '.[].tag_name').split('\n'),
  });
  if (problems.length > 0) throw new Error(`Nie wysyłam szkicu: ${problems.join('; ')}`);
  const paths = files.map((f) => `dist/${f}`);
  console.log(gh('release', 'create', `v${pkg.version}`, ...paths, '--repo', repo, '--draft', '--verify-tag', '--title', pkg.version, '--notes', ''));
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) run();
