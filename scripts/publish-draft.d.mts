export function draftFiles(version: string): string[];
/** How the switches in the exe differ from `electronFuses` in package.json. */
export function switchProblems(program: Buffer, fuses: Record<string, boolean>): string[];
export function draftProblems(input: {
  version: string;
  latest: string;
  exe: Buffer;
  program: Buffer;
  fuses: Record<string, boolean>;
  electron: string;
  keys: readonly string[];
  releases: string[];
}): string[];
