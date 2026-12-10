import type { Currency, ParsedPrice, VatMode } from './types';

const VAT_RATE = 0.23;

// One amount: either space-grouped thousands ("1 299,00") or digits with optional
// dot/comma thousands groups and an optional 1–2 digit decimal part ("1.299,00", "41.50").
const AMOUNT = /\d{1,3}(?:[   ]\d{3})+(?:[.,]\d{1,2})?(?!\d)|\d+(?:[.,]\d{3})*(?:[.,]\d{1,2})?(?!\d)/g;

const CURRENCIES: [RegExp, Currency][] = [
  [/zł|pln/i, 'PLN'],
  [/€|eur/i, 'EUR'],
  [/\$|usd/i, 'USD'],
  [/£|gbp/i, 'GBP'],
];

// "od 129 zł", "From €5", "As low as €41.50": a starting price, not the price.
const FROM_WORDING = /(^|[^\p{L}])(od|from|as low as|starting at)(?=$|[^\p{L}])/iu;

// What may stand right before a space-grouped amount for the first group to be thousands
// rather than something else ("iPhone 13 129,00 zł" is a model number followed by a price).
const PRICE_LABEL = /(^|[^\p{L}\p{N}]|netto|brutto|cena|price|vat)$/iu;

// "/1szt.", "/ szt.", "za 1 kpl.": the price is for one piece, and that "1" is not a second amount.
// Only a count of exactly one (or none) is dropped; "/ 10 szt." is a pack price and stays unreadable.
export const PER_UNIT =
  /(?:\/|(?<![\p{L}\p{N}])za)\s*(?:1\s*)?(?:szt(?:uk[aęi])?|kpl|komplet|op(?:ak)?|pcs?|pieces?|unit|item)(?![\p{L}\p{N}])\.?/giu;

function toNumber(raw: string): number | null {
  const s = raw.replace(/[   ]/g, '');
  const decimal = /[.,](\d{1,2})$/.exec(s);
  const wholePart = decimal ? s.slice(0, decimal.index) : s;
  // "129.000" or "1,299" with nothing else to go on: thousands or decimals? Not ours to guess.
  if (!decimal && wholePart.split(/[.,]/).length === 2) return null;
  const n = Number(decimal ? `${wholePart.replace(/[.,]/g, '')}.${decimal[1]}` : wholePart.replace(/[.,]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Reads a price out of shop text. `amount` is a number only when the text holds exactly
 * one unambiguous, non-zero amount that is not a "from" price; anything else yields null
 * and the raw text, so a doubtful price is shown as the shop wrote it rather than guessed.
 */
export function parsePrice(text: string, defaults: { currency: Currency; vatMode: VatMode }): ParsedPrice {
  const clean = text.replace(/\s+/g, ' ').trim();
  const currency = CURRENCIES.find(([re]) => re.test(clean))?.[1] ?? defaults.currency;

  const hasNetto = /netto/i.test(clean);
  const hasBrutto = /brutto/i.test(clean);
  const vatMode: VatMode = hasNetto === hasBrutto ? defaults.vatMode : hasNetto ? 'netto' : 'brutto';

  const priced = clean.replace(PER_UNIT, ' ');
  const matches = [...priced.matchAll(AMOUNT)];
  let amount: number | null = null;
  const only = matches.length === 1 ? matches[0] : undefined;
  if (only) {
    const before = priced.slice(0, only.index).trim();
    const spaceGrouped = /[   ]/.test(only[0]);
    if (!FROM_WORDING.test(before) && (!spaceGrouped || PRICE_LABEL.test(before))) {
      amount = toNumber(only[0]);
    }
  }
  return { amount, currency, vatMode, text: clean };
}

// Whole words only: "bez VAT" must not read as "z VAT".
const NET_LABEL = /(?<!\p{L})(?:netto|ex(?:cl)?\.?\s*vat|bez\s+vat)(?!\p{L})/iu;
const GROSS_LABEL = /(?<!\p{L})(?:brutto|incl?\.?\s*vat|z\s+vat)(?!\p{L})/iu;

/** 'netto' dla netto / ex. VAT / excl. VAT / bez VAT; 'brutto' dla brutto / inc. VAT / incl. VAT / z VAT; inaczej null. */
export function labelledVat(text: string): 'netto' | 'brutto' | null {
  const net = NET_LABEL.test(text);
  const gross = GROSS_LABEL.test(text);
  return net === gross ? null : net ? 'netto' : 'brutto';
}

export function convertVat(amount: number, from: 'netto' | 'brutto', to: 'netto' | 'brutto'): number {
  if (from === to) return amount;
  const v = from === 'netto' ? amount * (1 + VAT_RATE) : amount / (1 + VAT_RATE);
  return Math.round(v * 100) / 100;
}
