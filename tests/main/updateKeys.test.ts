import { createPublicKey } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { UPDATE_KEYS } from '../../src/main/updateKeys';

describe('UPDATE_KEYS', () => {
  it('holds at least one key: without any the program installs no update', () => {
    expect(UPDATE_KEYS.length).toBeGreaterThan(0);
    expect(new Set(UPDATE_KEYS).size).toBe(UPDATE_KEYS.length);
  });
  // signatureValid passes over a damaged key in silence, so a slip of the keyboard would show only in a release.
  it.each(UPDATE_KEYS)('%s is a whole Ed25519 key', (encoded) => {
    const key = createPublicKey({ key: Buffer.from(encoded, 'base64'), format: 'der', type: 'spki' });
    expect(key.asymmetricKeyType).toBe('ed25519');
    expect(key.export({ type: 'spki', format: 'der' }).toString('base64')).toBe(encoded);
  });
});
