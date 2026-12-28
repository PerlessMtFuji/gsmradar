import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fileSha512, signatureValid, signedText } from '../../src/core/updateSignature';

// Every key pair lives only for this run; no private key is written anywhere.
const spki = (key: KeyObject): string => key.export({ type: 'spki', format: 'der' }).toString('base64');
const main = generateKeyPairSync('ed25519');
const spare = generateKeyPairSync('ed25519');
const stranger = generateKeyPairSync('ed25519');
const keys = [spki(main.publicKey), spki(spare.publicKey)];

const version = '1.0.3';
const sha512 = createHash('sha512').update('installer').digest('base64');
const signWith = (key: KeyObject): string => sign(null, signedText(version, sha512), key).toString('base64');
const signature = signWith(main.privateKey);
const release = { version, sha512, signature };

describe('signedText', () => {
  it('is the fixed header, the version and the hash, with no trailing newline', () => {
    expect(signedText('1.0.3', 'abc+/==')).toEqual(Buffer.from('gsmradar-update-v1\n1.0.3\nabc+/=='));
  });
});

describe('signatureValid', () => {
  it('accepts a release signed with the main key', () => {
    expect(signatureValid(release, keys)).toBe(true);
  });

  it('accepts a release signed with the spare key', () => {
    expect(signatureValid({ ...release, signature: signWith(spare.privateKey) }, keys)).toBe(true);
  });

  it('rejects the signature of another version', () => {
    expect(signatureValid({ ...release, version: '1.0.4' }, keys)).toBe(false);
  });

  it('rejects the signature of another file', () => {
    const other = createHash('sha512').update('another installer').digest('base64');
    expect(signatureValid({ ...release, sha512: other }, keys)).toBe(false);
  });

  it('rejects a signature made with a key that is not on the list', () => {
    expect(signatureValid({ ...release, signature: signWith(stranger.privateKey) }, keys)).toBe(false);
  });

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['a number', 42],
    ['a list', [signature]],
    ['an empty text', ''],
    ['text that is not base64', '!!! not a signature !!!'],
    ['too few bytes', Buffer.alloc(63).toString('base64')],
    // Node's decoder would silently read each of these as the genuine 64 bytes.
    ['garbage after the signature', `${signature}!!!`],
    ['garbage inside the signature', `${signature.slice(0, 10)}\n${signature.slice(10)}`],
    ['the signature without padding', signature.replace(/=+$/, '')],
  ])('rejects %s instead of a signature', (_name, bad) => {
    expect(signatureValid({ ...release, signature: bad }, keys)).toBe(false);
  });

  it('rejects everything when there are no keys', () => {
    expect(signatureValid(release, [])).toBe(false);
  });

  it('skips a damaged key and still uses the others', () => {
    const damaged = Buffer.from('not a key').toString('base64');
    expect(signatureValid(release, [damaged])).toBe(false);
    expect(signatureValid(release, [damaged, ...keys])).toBe(true);
  });

  it('does not count a key of another type, even when its signature matches', () => {
    // RSA-512 signatures are 64 bytes long too, so only the key type tells them apart.
    const rsa = generateKeyPairSync('rsa', { modulusLength: 512 });
    const forged = signWith(rsa.privateKey);
    expect(Buffer.from(forged, 'base64')).toHaveLength(64);
    expect(signatureValid({ ...release, signature: forged }, [spki(rsa.publicKey)])).toBe(false);
    expect(signatureValid(release, [spki(rsa.publicKey), ...keys])).toBe(true);
  });
});

describe('fileSha512', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gsmradar-signature-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('hashes the whole file, in base64', async () => {
    // Larger than one stream chunk.
    const content = Buffer.alloc(300_000, 'gsmradar');
    const path = join(dir, 'installer.exe');
    await writeFile(path, content);
    expect(await fileSha512(path)).toBe(createHash('sha512').update(content).digest('base64'));
  });

  it('rejects a file that does not exist', async () => {
    await expect(fileSha512(join(dir, 'missing.exe'))).rejects.toThrow('ENOENT');
  });
});
