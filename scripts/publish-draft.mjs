// Wysyła zbudowane pliki z dist/ na GitHuba jako jeden szkic wydania. Użycie: npm run release (robi to na końcu).
// electron-builder umie to sam, ale wysyła pliki równolegle i potrafi założyć dwa niepełne szkice.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { signatureValid } from '../src/core/updateSignature.ts';
import { UPDATE_KEYS } from '../src/main/updateKeys.ts';

export const draftFiles = (version) => [`GSMRadar-Setup-${version}.exe`, `GSMRadar-Setup-${version}.exe.blockmap`, 'latest.yml'];

/** Electron's switches in the order they have in the exe; it keeps them after this text. */
const MARK = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
const SWITCHES = [
  'runAsNode',
  'enableCookieEncryption',
  'enableNodeOptionsEnvironmentVariable',
  'enableNodeCliInspectArguments',
  'enableEmbeddedAsarIntegrityValidation',
  'onlyLoadAppFromAsar',
  'loadBrowserProcessSpecificV8Snapshot',
  'grantFileProtocolExtraPrivileges',
];

export function switchProblems(program, fuses) {
  const at = program.indexOf(MARK);
  const [version, count, ...rest] = at === -1 ? [] : program.subarray(at + MARK.length, at + MARK.length + 2 + SWITCHES.length);
  if (version !== 1 || count < SWITCHES.length) return ['nie da się odczytać przełączników Electrona w dist/win-unpacked'];
  return Object.entries(fuses)
    .filter(([name, on]) => rest[SWITCHES.indexOf(name)] !== (on ? '1' : '0').charCodeAt(0))
    .map(([name, on]) => `program w dist/win-unpacked ma zły przełącznik ${name}: powinien być ${on ? 'włączony' : 'wyłączony'}`);
}

export function draftProblems({ version, latest, exe, program, fuses, electron, keys, releases }) {
  const field = (name) => new RegExp(`^${name}: (.+)$`, 'm').exec(latest)?.[1].trim();
  if (releases.includes(`v${version}`)) return [`na GitHubie jest już wydanie albo szkic v${version}`];
  if (field('version') !== version || field('path') !== draftFiles(version)[0]) return [`dist/latest.yml nie opisuje wersji ${version}`];
  const sha512 = createHash('sha512').update(exe).digest('base64');
  if (field('sha512') !== sha512) return ['instalator w dist/ nie jest tym, który opisuje latest.yml'];
  // Without cookie encryption it would also wipe every cookie its predecessor encrypted.
  const switches = switchProblems(program, fuses);
  if (switches.length > 0) return switches;
  if (!program.includes(`Electron/${electron}`)) return [`program w dist/win-unpacked nie zawiera Electron ${electron} z package-lock.json`];
  if (!signatureValid({ version, sha512, signature: field('gsmradarSignature') }, keys)) return ['dist/latest.yml nie ma prawidłowego podpisu wydawcy'];
  return [];
}

function run() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const pkg = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));
  const repo = `${pkg.build.publish.owner}/${pkg.build.publish.repo}`;
  const gh = (...args) => execFileSync('gh', args, { cwd: root, encoding: 'utf8' }).trim();
  const files = draftFiles(pkg.version);
  const program = 'win-unpacked/GSMRadar.exe';
  const missing = [...files, program].filter((f) => !existsSync(`${root}/dist/${f}`));
  if (missing.length > 0) throw new Error(`Nie wysyłam szkicu: brak w dist/: ${missing.join(', ')}`);
  const problems = draftProblems({
    version: pkg.version,
    latest: readFileSync(`${root}/dist/latest.yml`, 'utf8'),
    exe: readFileSync(`${root}/dist/${files[0]}`),
    program: readFileSync(`${root}/dist/${program}`),
    fuses: pkg.build.electronFuses,
    electron: JSON.parse(readFileSync(`${root}/package-lock.json`, 'utf8')).packages['node_modules/electron'].version,
    keys: UPDATE_KEYS,
    releases: gh('api', '--paginate', `repos/${repo}/releases`, '--jq', '.[].tag_name').split('\n'),
  });
  if (problems.length > 0) throw new Error(`Nie wysyłam szkicu: ${problems.join('; ')}`);
  const paths = files.map((f) => `dist/${f}`);
  console.log(gh('release', 'create', `v${pkg.version}`, ...paths, '--repo', repo, '--draft', '--verify-tag', '--title', pkg.version, '--notes', ''));
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) run();
