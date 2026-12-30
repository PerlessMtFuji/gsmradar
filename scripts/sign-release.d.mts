export function newKey(passphrase: string): { pem: string; publicKey: string };
export function publicKeyOf(pem: string, passphrase: string): string;
export function signLatest(input: { version: string; latest: string; exe: Buffer; pem: string; passphrase: string; keys: readonly string[] }): string;
export function newPassword(ask: (question: string) => Promise<string>, say: (text: string) => void): Promise<string>;
export function placeForKey(file: string): void;
export function insideFolder(folder: string, file: string): boolean;
