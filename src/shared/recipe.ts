import type { QueryLang, ShippingInfo } from './shipping';
import type { Currency, PageLang, VatMode } from './types';

/** The longest text (address, selector, ...) a saved recipe may hold; longer entries are skipped when loading. */
export const MAX_RECIPE_TEXT = 500;

/** Where to read one value on a card. `selector: ''` is the card itself; no `attr` means the element's text. */
export interface FieldRead { selector: string; attr?: string }
/**
 * Availability wording on a card. `whenAbsent: 'in-stock'`: the element is a badge that only unavailable
 * products carry ("Chwilowo niedostępny"), so a card without it is in stock. `count`: where such a card holds
 * the number of pieces; up to `lastUpTo` of them are what the store itself calls a small quantity.
 */
export interface AvailabilityRead extends FieldRead {
  whenAbsent?: 'in-stock';
  count?: FieldRead & { lastUpTo?: number };
}
export interface ImageRead { selector: string; from: 'img' | 'background' }
export type RecipeSearch =
  /** `template` holds exactly one `{query}`. */
  | { kind: 'url'; template: string }
  | { kind: 'form'; url: string; inputSelector: string; submitSelector?: string }
  /** The saved search address could not be kept safely: the store stays on the list until it is taught again. */
  | { kind: 'relearn' };
export type RecipeLogin =
  | { mode: 'none' }
  | { mode: 'detected'; selector: string; requiresLogin: boolean }
  | { mode: 'unknown' };
export interface RecipeFields {
  title: FieldRead;
  url: FieldRead;
  price: FieldRead;
  availability?: AvailabilityRead;
  image?: ImageRead;
  sku?: FieldRead;
}

/** Everything the program learned about a store, as data. `adapterFromRecipe` turns it into a StoreAdapter. */
export interface StoreRecipe {
  version: 1;
  id: string;
  name: string;
  homeUrl: string;
  loginUrl: string;
  taughtAt: string;
  currency: Currency;
  vatMode: VatMode;
  search: RecipeSearch;
  card: string;
  fields: RecipeFields;
  empty: { selector: string } | { unsure: true };
  login: RecipeLogin;
  /**
   * How to read a product's own page, for a store that opens it instead of a list when the search finds one
   * product. Its address is the page's own; other products on it ("related") are not results.
   */
  productPage?: { card: string; fields: Omit<RecipeFields, 'url'> };
  /** 0..1: the lower of the two learning attempts' share of cards with an amount. */
  priceRate: number;
  shipping?: ShippingInfo;
  queryLang?: QueryLang;
  /** Language the store's pages are asked for; absent = Polish. */
  pageLang?: PageLang;
}
