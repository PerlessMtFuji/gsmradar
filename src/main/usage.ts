import { PERIOD_KINDS, type PeriodKind, type Periods } from '../shared/periods';
import { dataFile, readJson, writeJson } from './settings';

/** Address of the counter (licznik/); empty = nothing is sent. */
export const USAGE_URL: string = 'https://wycena-licznik.perlessmtfuji.workers.dev/';

const SEND_TIMEOUT_MS = 10_000;
const FILE = 'usage.json';

/** The periods this installation has reported; a damaged file counts as none. */
export function loadReported(): Partial<Periods> {
  const raw = readJson(dataFile(FILE));
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const out: Partial<Periods> = {};
  for (const kind of PERIOD_KINDS) {
    const value = r[kind];
    if (typeof value === 'string') out[kind] = value;
  }
  return out;
}

export function saveReported(p: Periods): void {
  writeJson(dataFile(FILE), p);
}

/**
 * Tells the counter which periods have begun, and nothing else. Node's fetch, not Chromium's: that one would add
 * the user's language and system to the headers.
 */
export async function sendUsage(kinds: PeriodKind[], url: string = USAGE_URL): Promise<boolean> {
  if (url === '') return false;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'wycena-czesci' },
      body: JSON.stringify({ periods: kinds }),
      redirect: 'manual',
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    return response.status === 204;
  } catch {
    return false;
  }
}
