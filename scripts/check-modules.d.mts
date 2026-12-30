type Packages = Record<string, { version?: string; optional?: boolean }>;
export function moduleProblems(input: { lock: Packages; installed: Packages; electron: string | null }): string[];
