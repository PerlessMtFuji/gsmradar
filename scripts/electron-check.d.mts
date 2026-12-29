import type { FuseV1Config } from '@electron/fuses';

export function whereItStood(output: string): { text: string; at: string };
/** Name -> whether its first start is made without cookie encryption. */
export function listedScenarios(output: string): Map<string, boolean>;
export function checkFuses(electronFuses: Record<string, boolean>): FuseV1Config;
