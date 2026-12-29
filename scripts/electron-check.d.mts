import type { FuseV1Config } from '@electron/fuses';

export function whereItStood(output: string): { text: string; at: string };
export function checkFuses(electronFuses: Record<string, boolean>): FuseV1Config;
