import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';

/** Bytes of an Ed25519 signature. */
const SIGNATURE_LENGTH = 64;

/** What the publisher signs for a release: the version and the installer it stands for. */
export function signedText(version: string, sha512: string): Buffer {
  return Buffer.from(`gsmradar-update-v1\n${version}\n${sha512}`);
}

/** The signature's bytes, or null unless it is exactly the base64 of one: Node's decoder skips what it cannot read. */
function signatureBytes(signature: unknown): Buffer | null {
  if (typeof signature !== 'string') return null;
  const bytes = Buffer.from(signature, 'base64');
  return bytes.length === SIGNATURE_LENGTH && bytes.toString('base64') === signature ? bytes : null;
}

/** Whether one of the publisher's keys (Ed25519, SPKI DER in base64) signed this version and file. Never throws. */
export function signatureValid(
  o: { version: string; sha512: string; signature: unknown },
  keys: readonly string[],
): boolean {
  const bytes = signatureBytes(o.signature);
  if (!bytes) return false;
  return keys.some((encoded) => {
    try {
      const key = createPublicKey({ key: Buffer.from(encoded, 'base64'), format: 'der', type: 'spki' });
      // verify() would accept other kinds of key too.
      return key.asymmetricKeyType === 'ed25519' && verify(null, signedText(o.version, o.sha512), key, bytes);
    } catch {
      // A damaged key must not take the others with it.
      return false;
    }
  });
}

/** SHA-512 of a file in base64, the form latest.yml gives it in. */
export async function fileSha512(path: string): Promise<string> {
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('base64');
}
