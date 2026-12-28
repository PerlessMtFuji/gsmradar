/**
 * The publisher's public keys for release signatures: Ed25519, SPKI DER in base64, the main one and a spare.
 * The private halves are never in the repository or on GitHub. With no key here no release passes the check.
 */
export const UPDATE_KEYS: readonly string[] = [];
