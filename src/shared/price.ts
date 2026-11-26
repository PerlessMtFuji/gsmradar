import type { Currency, ParsedPrice, VatMode } from './types';

const VAT_RATE = 0.23;

// One amount: either space-grouped thousands ("1 299,00") or digits with optional
// dot/comma thousands groups and an optional 1–2 digit decimal part ("1.299,00", "41.50").
const AMOUNT = /\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d{1,2})?(?!\d)|\d+(?:[.,]\d{3})*(?:[.,]\d{1,2})?(?!\d)/g;

const CURRENCIES: [RegExp, Currency][] = [
  [/zł|pln/i, 'PLN'],
  [/€|eur/i, 'EUR'],
  [/\$|usd/i, 'USD'],
  [/£|gbp/i, 'GBP'],
];

function toNumber(raw: string): number | null {
  const s = raw.replace(/[ \u00a0\u202f]/g, '');
  const decimal = /[.,](\d{1,2})$/.exec(s);
  const whole = (decimal ? s.slice(0, decimal.index) : s).replace(/[.,]/g, '');
  const n = Number(decimal ? `${whole}.${decimal[1]}` : whole);
  return Number.isFinite(n) ? n : null;
}

/**
 * Reads a price out of shop text. `amount` is a number only when the text holds exactly
 * one amount that is not a "from" price; anything ambiguous yields null and the raw text.
 */
export function parsePrice(text: string, defaults: { currency: Currency; vatMode: VatMode }): ParsedPrice {
  const clean = text.replace(/\s+/g, ' ').trim();
  const currency = CURRENCIES.find(([re]) => re.test(clean))?.[1] ?? defaults.currency;

  const hasNetto = /netto/i.test(clean);
  const hasBrutto = /brutto/i.test(clean);
  const vatMode: VatMode = hasNetto === hasBrutto ? defaults.vatMode : hasNetto ? 'netto' : 'brutto';

  const matches = [...clean.matchAll(AMOUNT)];
  let amount: number | null = null;
  const only = matches.length === 1 ? matches[0] : undefined;
  if (only && !/(^|[^\p{L}])(od|from)\s*$/iu.test(clean.slice(0, only.index))) {
    amount = toNumber(only[0]);
  }
  return { amount, currency, vatMode, text: clean };
}

export function convertVat(amount: number, from: 'netto' | 'brutto', to: 'netto' | 'brutto'): number {
  if (from === to) return amount;
  const v = from === 'netto' ? amount * (1 + VAT_RATE) : amount / (1 + VAT_RATE);
  return Math.round(v * 100) / 100;
}
