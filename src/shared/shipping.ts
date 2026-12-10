import { isStoreUrl } from '../core/diagnostics';
import type { Currency } from './types';

export interface ShippingMethod { label: string; cost: number }
export interface ShippingInfo {
  currency: Currency;
  vat: 'netto' | 'brutto';
  freeFrom?: number;
  freeNote?: string;
  /** At least one, ascending by cost. */
  methods: ShippingMethod[];
  /** YYYY-MM-DD */
  checkedAt: string;
  /** https page of the store the data came from. */
  sourceUrl: string;
}
/** Language of the words a store's search understands. */
export type QueryLang = 'pl' | 'en' | 'both';

const CURRENCIES: readonly string[] = ['PLN', 'EUR', 'USD', 'GBP'] satisfies Currency[];
const MAX_METHODS = 10;
const MAX_LABEL = 80;
const MAX_NOTE = 200;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const money = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** The valid shipping data, with methods sorted by cost; null for anything else. */
export function sanitizeShipping(raw: unknown, homeUrl: string): ShippingInfo | null {
  if (!isObj(raw)) return null;
  if (typeof raw.currency !== 'string' || !CURRENCIES.includes(raw.currency)) return null;
  if (raw.vat !== 'netto' && raw.vat !== 'brutto') return null;
  if (typeof raw.checkedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.checkedAt)) return null;
  if (typeof raw.sourceUrl !== 'string') return null;
  try {
    if (new URL(raw.sourceUrl).protocol !== 'https:' || !isStoreUrl(homeUrl, raw.sourceUrl)) return null;
  } catch {
    return null;
  }
  if (!Array.isArray(raw.methods) || raw.methods.length < 1 || raw.methods.length > MAX_METHODS) return null;
  const methods: ShippingMethod[] = [];
  for (const m of raw.methods) {
    if (!isObj(m) || typeof m.label !== 'string' || m.label === '' || m.label.length > MAX_LABEL || !money(m.cost)) return null;
    methods.push({ label: m.label, cost: m.cost });
  }
  methods.sort((a, b) => a.cost - b.cost);

  const out: ShippingInfo = { currency: raw.currency as Currency, vat: raw.vat, methods, checkedAt: raw.checkedAt, sourceUrl: raw.sourceUrl };
  if (raw.freeFrom !== undefined) {
    if (typeof raw.freeFrom !== 'number' || !Number.isFinite(raw.freeFrom) || raw.freeFrom <= 0) return null;
    out.freeFrom = raw.freeFrom;
  }
  if (raw.freeNote !== undefined) {
    if (typeof raw.freeNote !== 'string' || raw.freeNote.length > MAX_NOTE) return null;
    out.freeNote = raw.freeNote;
  }
  return out;
}
