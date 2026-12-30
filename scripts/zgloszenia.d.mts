export interface Row { id: number; day: string; version: string; text: string; contact: string; file: number }
export function plain(text: string): string;
export function shown(row: Row): string;
export function wanted(args: string[]): { what: 'list' | 'file' | 'remove'; id?: string; sql: string } | null;
