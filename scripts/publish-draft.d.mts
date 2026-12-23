export function draftFiles(version: string): string[];
export function draftProblems(input: { version: string; latest: string; exe: Buffer; program: Buffer; releases: string[] }): string[];
export function cookiesEncrypted(program: Buffer): boolean;
