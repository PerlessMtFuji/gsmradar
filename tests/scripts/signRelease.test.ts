import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, parse } from 'node:path';
import { describe, expect, it } from 'vitest';
import { insideFolder, newKey, newPassword, placeForKey, publicKeyOf, signLatest } from '../../scripts/sign-release.mjs';
import { signatureValid } from '../../src/core/updateSignature';

const exe = Buffer.from('instalator');
const sha512 = createHash('sha512').update(exe).digest('base64');
const latest = `version: 1.2.3\npath: GSMRadar-Setup-1.2.3.exe\nsha512: ${sha512}\nreleaseDate: '2027-01-01'\n`;
const { pem, publicKey } = newKey('hasło do prób');
const signed = (over: object = {}) => signLatest({ version: '1.2.3', latest, exe, pem, passphrase: 'hasło do prób', keys: [publicKey], ...over });
const signatureIn = (text: string): string | undefined => /^gsmradarSignature: (.+)$/m.exec(text)?.[1];

describe('newKey', () => {
  it('gives a private key nobody can read without the password', () => {
    expect(pem).toMatch(/^-----BEGIN ENCRYPTED PRIVATE KEY-----/);
  });
  it('refuses a short password', () => {
    expect(() => newKey('krótkie')).toThrow('12');
  });
});

describe('publicKeyOf', () => {
  it('gives the public key back to whoever knows the password', () => {
    expect(publicKeyOf(pem, 'hasło do prób')).toBe(publicKey);
    expect(() => publicKeyOf(pem, 'inne hasło do prób')).toThrow('hasło');
  });
});

describe('signLatest', () => {
  it('adds the signature the program accepts and leaves the rest alone', () => {
    const text = signed();
    expect(text.startsWith(latest)).toBe(true);
    expect(signatureValid({ version: '1.2.3', sha512, signature: signatureIn(text) }, [publicKey])).toBe(true);
  });
  it('replaces an earlier signature', () => {
    expect(signed({ latest: `${latest}gsmradarSignature: stary\n` })).toBe(signed());
  });
  it.each([
    ['the installer is another file', { exe: Buffer.from('inny') }, 'instalator'],
    ['latest.yml is of another version', { version: '1.2.4' }, 'latest.yml'],
    ['the password is wrong', { passphrase: 'inne hasło do prób' }, 'hasło'],
    ['the program does not know the key', { keys: [newKey('hasło do prób').publicKey] }, 'updateKeys.ts'],
  ])('signs nothing when %s', (_n, over, word) => {
    expect(() => signed(over)).toThrow(word);
  });
});

describe('newPassword', () => {
  it('asks until one is long enough and typed twice the same, and says what was wrong', async () => {
    const typed = ['krótkie', 'dość długie hasło', 'inne długie hasło', 'dość długie hasło', 'dość długie hasło'];
    const said: string[] = [];
    const password = await newPassword(async () => typed.shift()!, (text) => said.push(text));
    expect(password).toBe('dość długie hasło');
    expect(typed).toEqual([]);
    expect(said).toEqual([expect.stringContaining('ma 7 znaków'), expect.stringContaining('różnią')]);
  });
});

describe('placeForKey', () => {
  it('takes the main folder of a drive, which Windows does not let anybody make', () => {
    expect(() => placeForKey(join(parse(tmpdir()).root, 'gsmradar-nie-ma-takiego.pem'))).not.toThrow();
  });
  it('makes a missing folder, and refuses a file already there before anybody types a password', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gsmradar-klucz-'));
    try {
      const file = join(dir, 'nowy', 'klucz.pem');
      placeForKey(file);
      expect(existsSync(join(dir, 'nowy'))).toBe(true);
      expect(existsSync(file)).toBe(false);
      writeFileSync(file, 'klucz');
      expect(() => placeForKey(file)).toThrow('już jest');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('insideFolder', () => {
  it('knows a key kept in the project, where it could be sent to GitHub', () => {
    expect(insideFolder('C:\\projekt', 'C:\\projekt\\klucze\\a.pem')).toBe(true);
    expect(insideFolder('C:\\projekt', 'c:\\PROJEKT\\a.pem')).toBe(true);
    expect(insideFolder('C:\\projekt', 'C:\\projekt-klucze\\a.pem')).toBe(false);
    expect(insideFolder('C:\\projekt', 'D:\\a.pem')).toBe(false);
  });
});
