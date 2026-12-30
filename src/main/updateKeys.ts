/**
 * The publisher's public keys for release signatures: Ed25519, SPKI DER in base64, the main one and a spare.
 * The private halves are never in the repository or on GitHub. With no key here no release passes the check.
 */
export const UPDATE_KEYS: readonly string[] = [
  'MCowBQYDK2VwAyEAxDfR1t4hVe5WyWIbtANc6eVBRXe9Uy3sDVvhX93CZrw=',
  'MCowBQYDK2VwAyEAg1f3C6BDozy0R4m8/X3PKDTH8JZL8uubmQzH17tPrE8=',
];
