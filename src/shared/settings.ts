import type { ShippingOverride } from './shipping';
import { DEFAULT_SETTINGS, SORT_KEYS, type Lexicon, type Settings, type SortKey } from './types';

export const MIN_TIMEOUT_MS = 5000;
export const MAX_TIMEOUT_MS = 60000;

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');

const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

function sanitizeOverrides(raw: unknown): Record<string, ShippingOverride> {
  const out: Record<string, ShippingOverride> = {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw)) {
    if (typeof v !== 'object' || v === null) continue;
    const { freeFrom, cost, setAt } = v as Record<string, unknown>;
    if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0) continue;
    if (freeFrom !== null && (typeof freeFrom !== 'number' || !Number.isFinite(freeFrom) || freeFrom <= 0)) continue;
    if (!isDay(setAt)) continue;
    out[id] = { freeFrom, cost, setAt };
  }
  return out;
}

/** Turns whatever was stored on disk into valid settings; anything malformed falls back to its default. */
export function sanitizeSettings(raw: unknown): Settings {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const timeout = typeof r['timeoutMs'] === 'number' && Number.isFinite(r['timeoutMs']) ? r['timeoutMs'] : DEFAULT_SETTINGS.timeoutMs;
  return {
    disabledStores: isStringArray(r['disabledStores']) ? r['disabledStores'] : DEFAULT_SETTINGS.disabledStores,
    timeoutMs: Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, timeout)),
    compareVat: r['compareVat'] === 'netto' || r['compareVat'] === 'brutto' ? r['compareVat'] : DEFAULT_SETTINGS.compareVat,
    sort: SORT_KEYS.includes(r['sort'] as SortKey) ? (r['sort'] as SortKey) : DEFAULT_SETTINGS.sort,
    availableFirst: typeof r['availableFirst'] === 'boolean' ? r['availableFirst'] : DEFAULT_SETTINGS.availableFirst,
    shippingOverrides: sanitizeOverrides(r['shippingOverrides']),
  };
}

/** The lexicon file is edited by hand, so a broken one must not take the program down. */
export function sanitizeLexicon(raw: unknown, fallback: Lexicon): Lexicon {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const synonyms = r['synonyms'];
  if (!Array.isArray(synonyms) || !synonyms.every(isStringArray) || !isStringArray(r['variants'])) return fallback;
  return { synonyms, variants: r['variants'] };
}
