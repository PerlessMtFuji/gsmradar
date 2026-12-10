import { isStoreUrl } from '../core/diagnostics';
import { convertVat } from './price';
import type { Currency, VatMode } from './types';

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

/** What the user typed in for a store whose shipping could not be read; always brutto. */
export interface ShippingOverride { freeFrom: number | null; cost: number; setAt: string }

/** The data after applying the user's entry; null when there is neither. The result is not re-sanitized, so sourceUrl may be ''. */
export function effectiveShipping(info: ShippingInfo | undefined, o: ShippingOverride | undefined, currency: Currency): ShippingInfo | null {
  if (!o) return info ?? null;
  const out: ShippingInfo = {
    currency,
    vat: 'brutto',
    methods: [{ label: 'wysyłka', cost: o.cost }],
    checkedAt: o.setAt,
    sourceUrl: info?.sourceUrl ?? '',
  };
  if (o.freeFrom !== null) out.freeFrom = o.freeFrom;
  if (info?.freeNote !== undefined) out.freeNote = info.freeNote;
  return out;
}

export interface ShippingBadge { kind: 'free' | 'cost' | 'info'; text: string; tooltip: string }

const SIGN: Record<Currency, string> = { PLN: 'zł', EUR: '€', USD: '$', GBP: '£' };

function amountText(n: number, c: Currency): string {
  return `${n.toFixed(2).replace('.', ',').replace(/,00$/, '')} ${SIGN[c]}`;
}

/** The badge for one offer; null when there is nothing trustworthy to say. */
export function shippingBadge(
  price: { amount: number | null; currency: Currency; vatMode: VatMode },
  info: ShippingInfo | null,
  compareVat: 'netto' | 'brutto',
): ShippingBadge | null {
  if (!info || price.currency !== info.currency) return null;
  const c = info.currency;
  // EUR amounts are never converted: the rate would be a guess, and so would the "≈".
  const convert = info.vat !== compareVat && c !== 'EUR';
  const shown = (n: number): string => (convert ? '≈' : '') + amountText(convert ? convertVat(n, info.vat, compareVat) : n, c);

  const lines: string[] = [];
  if (info.freeFrom !== undefined) {
    lines.push(`Darmowa dostawa od ${amountText(info.freeFrom, c)} ${info.vat}${info.freeNote ? ` (${info.freeNote})` : ''}`);
  }
  for (const m of info.methods) lines.push(`${m.label}: ${amountText(m.cost, c)} ${info.vat}`);
  lines.push(`Sprawdzono: ${info.checkedAt}`);
  const tooltip = lines.join('\n');

  const cost = info.methods[0]!.cost;
  if (price.amount === null || price.vatMode === 'nieznane') {
    const text = `wysyłka ${shown(cost)}` + (info.freeFrom !== undefined ? ` · gratis od ${shown(info.freeFrom)}` : '');
    return { kind: 'info', text, tooltip };
  }
  if (info.freeFrom !== undefined) {
    const amount = price.vatMode === info.vat || c === 'EUR' ? price.amount : convertVat(price.amount, price.vatMode, info.vat);
    if (amount >= info.freeFrom) return { kind: 'free', text: `wysyłka gratis${info.freeNote ? '*' : ''}`, tooltip };
  }
  return { kind: 'cost', text: `+${shown(cost)} wysyłka`, tooltip };
}
