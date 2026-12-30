import { cleanPhrase } from './lexicon';
import type { ShippingOverride } from './shipping';
import { DEFAULT_SETTINGS, SORT_KEYS, type Lexicon, type Settings, type SortKey } from './types';

export const MIN_TIMEOUT_MS = 5000;
export const MAX_TIMEOUT_MS = 60000;
export const MIN_SCALE = 80;
export const MAX_SCALE = 160;
export const SCALE_STEP = 10;

/** A result size within its range, on a step of the slider; anything that is not a number is the default. */
export function clampScale(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_SETTINGS.resultScale;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(raw / SCALE_STEP) * SCALE_STEP));
}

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

type Flag = 'onlyMatching' | 'onlyAvailable' | 'rawResults' | 'useSynonyms' | 'useVariants' | 'openOffersInBrowser' | 'countUse' | 'countNoticeSeen';

/** Turns whatever was stored on disk into valid settings; anything malformed falls back to its default. */
export function sanitizeSettings(raw: unknown): Settings {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const timeout = typeof r['timeoutMs'] === 'number' && Number.isFinite(r['timeoutMs']) ? r['timeoutMs'] : DEFAULT_SETTINGS.timeoutMs;
  const enabledStores = isStringArray(r['enabledStores']) ? [...new Set(r['enabledStores'])] : DEFAULT_SETTINGS.enabledStores;
  const flag = (key: Flag): boolean => (typeof r[key] === 'boolean' ? r[key] : DEFAULT_SETTINGS[key]);
  return {
    enabledStores,
    favoriteStores: isStringArray(r['favoriteStores']) ? [...new Set(r['favoriteStores'])] : DEFAULT_SETTINGS.favoriteStores,
    timeoutMs: Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, timeout)),
    compareVat: r['compareVat'] === 'netto' || r['compareVat'] === 'brutto' ? r['compareVat'] : DEFAULT_SETTINGS.compareVat,
    sort: SORT_KEYS.includes(r['sort'] as SortKey) ? (r['sort'] as SortKey) : DEFAULT_SETTINGS.sort,
    onlyMatching: flag('onlyMatching'),
    onlyAvailable: flag('onlyAvailable'),
    rawResults: flag('rawResults'),
    useSynonyms: flag('useSynonyms'),
    useVariants: flag('useVariants'),
    shippingOverrides: sanitizeOverrides(r['shippingOverrides']),
    openOffersInBrowser: flag('openOffersInBrowser'),
    resultScale: clampScale(r['resultScale']),
    resultView: r['resultView'] === 'grid' || r['resultView'] === 'list' ? r['resultView'] : DEFAULT_SETTINGS.resultView,
    startDone: typeof r['startDone'] === 'boolean' ? r['startDone'] : enabledStores.length > 0,
    countUse: flag('countUse'),
    countNoticeSeen: flag('countNoticeSeen'),
  };
}

/** The stores the user selected, in the order of `stores`; a selected id the program no longer knows is skipped. */
export function selectedStores<T extends { id: string }>(stores: T[], settings: Settings): T[] {
  return stores.filter((s) => settings.enabledStores.includes(s.id));
}

/** The settings with the store selected; the same object when it already is. */
export function enableStore(settings: Settings, id: string): Settings {
  if (settings.enabledStores.includes(id)) return settings;
  return { ...settings, enabledStores: [...settings.enabledStores, id] };
}

/** The settings without the store in the selection; the same object when it was not there. */
export function dropStore(settings: Settings, id: string): Settings {
  if (!settings.enabledStores.includes(id)) return settings;
  return { ...settings, enabledStores: settings.enabledStores.filter((s) => s !== id) };
}

/** The settings with the store marked as a favourite, or without the mark when it had one. */
export function toggleFavorite(settings: Settings, id: string): Settings {
  const marked = settings.favoriteStores.includes(id);
  return { ...settings, favoriteStores: marked ? settings.favoriteStores.filter((s) => s !== id) : [...settings.favoriteStores, id] };
}

/**
 * The lexicon as stored or sent by the editor; a malformed one gives `fallback` (the same object), so a broken
 * file never takes the program down. Phrases lose outer and doubled spaces; empty phrases and groups are dropped.
 */
export function sanitizeLexicon(raw: unknown, fallback: Lexicon): Lexicon {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const synonyms = r['synonyms'];
  if (!Array.isArray(synonyms) || !synonyms.every(isStringArray) || !isStringArray(r['variants'])) return fallback;
  const clean = (list: string[]): string[] => list.map(cleanPhrase).filter((p) => p !== '');
  return { synonyms: synonyms.map(clean).filter((g) => g.length > 0), variants: clean(r['variants']) };
}
