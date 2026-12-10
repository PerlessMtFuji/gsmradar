// The store-teaching wizard's recipe draft: pure helpers the teach controller builds the recipe with.
// See docs/superpowers/specs/2026-12-09-kreator-hurtowni-design.md, "Przepis hurtowni".
import { isStoreUrl } from './diagnostics';
import type { CardGuess } from './guess';
import { type CardRun, readCards } from './recipeAdapter';
import type { Reading, TeachState } from './teachFlow';
import { labelledVat } from '../shared/price';
import type { FieldRead, RecipeFields, RecipeLogin, RecipeSearch, StoreRecipe } from '../shared/recipe';
import type { Currency, VatMode } from '../shared/types';

const MAX_URL = 500;
export const CURRENCY_SIGN = /zł|pln|€|eur|\$|usd|£|gbp/i;

/** What the program reads on a card so far. */
export interface Draft {
  card: string;
  fields: RecipeFields;
  /** The VAT label the guess saw next to the price, when the price text itself has none. */
  priceVat: 'netto' | 'brutto' | null;
}
/** One results page of a trial. */
export interface Trial { doc: Document; url: string }
export interface CheckResult { empty: StoreRecipe['empty']; login: RecipeLogin; priceRate: number }

export const NO_PRICE: FieldRead = { selector: '' };

export function draftFromGuess(g: CardGuess, price = g.prices[0]): Draft {
  const { title, url, availability, image } = g.fields;
  return {
    card: g.card,
    fields: { title, url, price: price?.read ?? NO_PRICE, ...(availability ? { availability } : {}), ...(image ? { image } : {}) },
    priceVat: price?.vat ?? null,
  };
}

export function readTrial(d: Draft, t: Trial, homeUrl: string, currency: Currency, vatMode: VatMode): CardRun {
  try {
    return readCards(t.doc, t.url, { id: 'teach', homeUrl, currency, vatMode, card: d.card, fields: d.fields });
  } catch {
    return { products: [], matched: 0 }; // a selector the page cannot use reads nothing
  }
}

/** The first product as the panel shows it; null when nothing was read. */
export function readingOf(run: CardRun, d: Draft): Reading | null {
  const first = run.products[0];
  if (!first) return null;
  return {
    count: run.products.length,
    title: first.title,
    priceText: first.price.text,
    stock: first.inStock,
    hasAvailability: d.fields.availability !== undefined,
    // The first product alone cannot show a badge is read right; the count can be compared with the page.
    ...(d.fields.availability?.whenAbsent ? { markedOut: run.products.filter((p) => p.inStock === false).length } : {}),
  };
}

/** What the VAT and currency questions need to know about the first price. */
export function askOf(run: CardRun, d: Draft): TeachState['ask'] {
  const text = run.products[0]?.price.text ?? '';
  return { amountText: text, labelled: labelledVat(text) ?? d.priceVat, needCurrency: !CURRENCY_SIGN.test(text) };
}

/** The card, name and price (and availability, when read) to mark on the page. */
export function markOf(d: Draft): { card: string; fields: string[] } {
  const { title, price, availability } = d.fields;
  return { card: d.card, fields: [title.selector, price.selector, ...(availability ? [availability.selector] : [])] };
}

export const hostName = (url: string): string => new URL(url).hostname.replace(/^www\./, '');

/** The page the user is on, when it is a usable https page of the store; otherwise `fallback`. */
export function storePageOr(homeUrl: string, url: string | undefined, fallback: string): string {
  if (!url || url.length > MAX_URL || !isStoreUrl(homeUrl, url)) return fallback;
  try {
    return new URL(url).protocol === 'https:' ? url : fallback;
  } catch {
    return fallback;
  }
}

/** Whether two selectors pick exactly the same elements of the page. */
export function sameElements(doc: Document, a: string, b: string): boolean {
  try {
    const x = [...doc.querySelectorAll(a)];
    const y = [...doc.querySelectorAll(b)];
    return x.length === y.length && x.every((el, i) => el === y[i]);
  } catch {
    return false;
  }
}

export function buildRecipe(x: {
  id: string; name: string; homeUrl: string; loginUrl: string; taughtAt: string;
  currency: Currency; vatMode: VatMode; search: RecipeSearch; draft: Draft; checks: CheckResult;
}): StoreRecipe {
  return {
    version: 1,
    id: x.id,
    name: x.name,
    homeUrl: x.homeUrl,
    loginUrl: x.loginUrl,
    taughtAt: x.taughtAt,
    currency: x.currency,
    vatMode: x.vatMode,
    search: x.search,
    card: x.draft.card,
    fields: x.draft.fields,
    empty: x.checks.empty,
    login: x.checks.login,
    priceRate: x.checks.priceRate,
  };
}

/** Path of child positions from the root element, to find "the same" element in a later snapshot. */
export function pathOf(el: Element): number[] {
  const path: number[] = [];
  for (let e: Element = el; e.parentElement; e = e.parentElement) path.unshift([...e.parentElement.children].indexOf(e));
  return path;
}

export function atPath(doc: Document, path: number[]): Element | null {
  let el: Element | null = doc.documentElement;
  for (const i of path) el = el?.children[i] ?? null;
  return el;
}
