// Podpisuje zbudowane wydanie kluczem wydawcy (Ed25519, za darmo): dopisuje podpis do dist/latest.yml. Bez niego program
// nie zainstaluje aktualizacji. Użycie: npm run release (robi to przed wysłaniem szkicu).
// Nowy klucz: npm run klucz -- <plik poza projektem>. Jego klucz publiczny jeszcze raz: npm run klucz:publiczny -- <plik>. Klucz prywatny i hasło zna tylko wydawca.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { signatureValid, signedText } from '../src/core/updateSignature.ts';
import { UPDATE_KEYS } from '../src/main/updateKeys.ts';

const MIN_PASSWORD = 12;
const DEFAULT_KEY = join(homedir(), '.gsmradar', 'klucz-wydan.pem');

const spki = (key) => key.export({ type: 'spki', format: 'der' }).toString('base64');

export function newKey(passphrase) {
  if (passphrase.length < MIN_PASSWORD) throw new Error(`Hasło musi mieć co najmniej ${MIN_PASSWORD} znaków`);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { pem: privateKey.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase }), publicKey: spki(publicKey) };
}

function openKey(pem, passphrase) {
  try {
    return createPrivateKey({ key: pem, passphrase });
  } catch {
    throw new Error('Nie da się otworzyć klucza: złe hasło albo uszkodzony plik');
  }
}

export const publicKeyOf = (pem, passphrase) => spki(createPublicKey(openKey(pem, passphrase)));

/** latest.yml with the signature of this version and installer. */
export function signLatest({ version, latest, exe, pem, passphrase, keys }) {
  const field = (name) => new RegExp(`^${name}: (.+)$`, 'm').exec(latest)?.[1].trim();
  const sha512 = createHash('sha512').update(exe).digest('base64');
  if (field('version') !== version) throw new Error(`dist/latest.yml nie opisuje wersji ${version}`);
  if (field('sha512') !== sha512) throw new Error('instalator w dist/ nie jest tym, który opisuje latest.yml');
  const key = openKey(pem, passphrase);
  if (!keys.includes(spki(createPublicKey(key)))) throw new Error('Programu nie zbudowano z tym kluczem: nie ma go w src/main/updateKeys.ts');
  const signature = sign(null, signedText(version, sha512), key).toString('base64');
  if (!signatureValid({ version, sha512, signature }, keys)) throw new Error('Program nie przyjąłby tego podpisu');
  const rest = latest.replace(/^gsmradarSignature:.*(?:\r?\n|$)/gm, '');
  return `${rest}${rest.endsWith('\n') ? '' : '\n'}gsmradarSignature: ${signature}\n`;
}

export function insideFolder(folder, file) {
  const way = relative(resolve(folder), resolve(file));
  return way !== '' && !way.startsWith('..') && !isAbsolute(way);
}

/** Asks in the terminal and shows nothing of the answer. */
async function askPassword(question) {
  if (!process.stdin.isTTY) throw new Error('O hasło klucza można zapytać tylko w terminalu');
  process.stdout.write(question);
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const lines = createInterface({ input: process.stdin, output: silent, terminal: true });
  try {
    return await lines.question('');
  } finally {
    lines.close();
    process.stdout.write('\n');
  }
}

/** Asks for a new password until there is a good one; `ask` gives what was typed, `say` shows a line. */
export async function newPassword(ask, say) {
  while (true) {
    const typed = await ask(`Hasło nowego klucza (co najmniej ${MIN_PASSWORD} znaków): `);
    if (typed.length < MIN_PASSWORD) say(`Za krótkie: ma ${typed.length} znaków, a potrzeba co najmniej ${MIN_PASSWORD}. Wpisz inne.`);
    else if (typed !== (await ask('Powtórz hasło: '))) say('Hasła się różnią. Wpisz je od nowa.');
    else return typed;
  }
}

function keyFile(root, given) {
  const file = resolve(given ?? process.env.GSMRADAR_KEY ?? DEFAULT_KEY);
  if (insideFolder(root, file)) throw new Error('Klucz prywatny nie może leżeć w folderze projektu');
  return file;
}

/** Gets the folder ready for a new key; throws when a file is already there. */
export function placeForKey(file) {
  if (existsSync(file)) throw new Error(`Plik ${file} już jest. Podaj inną nazwę`);
  const folder = dirname(file);
  // Windows refuses to make the main folder of a drive, even one that is there.
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
}

/** Shows the public key and leaves it in a file beside the private one; it is no secret. */
function givePublic(file, publicKey) {
  writeFileSync(`${file}.publiczny.txt`, `${publicKey}\n`, 'utf8');
  console.log(`Klucz publiczny jest też w pliku ${file}.publiczny.txt. Dopisz go do src/main/updateKeys.ts:\n'${publicKey}',`);
}

async function showPublic(root, given) {
  const file = keyFile(root, given);
  givePublic(file, publicKeyOf(readFileSync(file, 'utf8'), await askPassword(`Hasło klucza ${file}: `)));
}

async function makeKey(root, given) {
  const file = keyFile(root, given);
  placeForKey(file);
  const passphrase = await newPassword(askPassword, console.log);
  const { pem, publicKey } = newKey(passphrase);
  // `wx`: never over a key already there.
  writeFileSync(file, pem, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  console.log(`Klucz prywatny: ${file}\nZrób jego kopię poza tym komputerem i nikomu go nie dawaj.`);
  givePublic(file, publicKey);
}

async function signBuilt(root) {
  const { version } = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));
  const file = keyFile(root);
  const pem = readFileSync(file, 'utf8');
  const latest = `${root}/dist/latest.yml`;
  const signed = signLatest({
    version,
    latest: readFileSync(latest, 'utf8'),
    exe: readFileSync(`${root}/dist/GSMRadar-Setup-${version}.exe`),
    pem,
    passphrase: await askPassword(`Hasło klucza ${file}: `),
    keys: UPDATE_KEYS,
  });
  writeFileSync(latest, signed, 'utf8');
  console.log(`Podpisano wersję ${version}.`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const [what, path] = process.argv.slice(2);
  try {
    if (what === '--nowy-klucz') await makeKey(root, path);
    else if (what === '--klucz-publiczny') await showPublic(root, path);
    else await signBuilt(root);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
