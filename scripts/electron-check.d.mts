import type { FuseV1Config } from '@electron/fuses';

export function checkFuses(electronFuses: Record<string, boolean>): FuseV1Config;
