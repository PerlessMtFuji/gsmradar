import type { ShippingOverride } from './shipping';
export type Currency = 'PLN' | 'EUR' | 'USD' | 'GBP';
export type VatMode = 'netto' | 'brutto' | 'nieznane';
/** The language a store's pages are asked for. */
export type PageLang = 'pl' | 'en';

export interface ParsedPrice {
  amount: number | null;
  currency: Currency;
  vatMode: VatMode;
  text: string;
}

export interface Product {
  storeId: string;
  title: string;
  price: ParsedPrice;
  availabilityText: string;
  inStock: boolean | null;
  url: string;
  sku?: string;
  /** Absolute http(s) address of the card thumbnail; absent = no thumbnail. */
  imageUrl?: string;
  /** Explicit quality label from the card; takes precedence over classifyQuality. */
  qualityHint?: Quality;
}

export type StoreStatus =
  | { kind: 'queued' }
  | { kind: 'searching' }
  | { kind: 'ok'; count: number; guest: boolean; login?: 'unchecked'; priceDoubt?: true; sent?: string }
  | { kind: 'empty'; unsure?: true; sent?: string }
  | { kind: 'login' }
  | { kind: 'challenge' }
  | { kind: 'error'; message: string }
  | { kind: 'timeout' };

export interface Lexicon {
  synonyms: string[][];
  variants: string[];
}

export type SortKey = 'price-asc' | 'price-desc' | 'store' | 'title';
export const SORT_KEYS: readonly SortKey[] = ['price-asc', 'price-desc', 'store', 'title'];

export type ResultView = 'list' | 'grid';

export interface Settings {
  /** The stores the user chose to search. A store is never searched unless it is here: nothing is selected for the user. */
  enabledStores: string[];
  /** The stores whose offers stand out in the results. A store taken out of the selection keeps its mark for when it comes back. */
  favoriteStores: string[];
  timeoutMs: number;
  compareVat: 'netto' | 'brutto';
  sort: SortKey;
  /** Offers without all the words of the phrase, or for another model, are left out of the results. */
  onlyMatching: boolean;
  /** Offers the store says are out of stock are left out of the results. */
  onlyAvailable: boolean;
  /** Nothing is left out on our side: the results hold every offer the stores returned. */
  rawResults: boolean;
  /** Words of one synonym group count as the same, and a store gets the query in its own language. */
  useSynonyms: boolean;
  /** "iphone 13" leaves out "13 Pro Max". */
  useVariants: boolean;
  /** Shipping typed in by the user, by store id. */
  shippingOverrides: Record<string, ShippingOverride>;
  /** A clicked offer opens in the user's default browser (where they are logged in to buy) instead of the store's window. */
  openOffersInBrowser: boolean;
  /** The size of the offers in the results, in percent: text and pictures alike. */
  resultScale: number;
  resultView: ResultView;
  /** The first-run onboarding is over (or was never needed); a settings file from before it counts as done when it has stores. */
  startDone: boolean;
  /** The program may tell the counter that it is in use (see src/main/usage.ts). */
  countUse: boolean;
  /** The window has told the user about the counter; nothing is sent before that. */
  countNoticeSeen: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  enabledStores: [],
  favoriteStores: [],
  timeoutMs: 15000,
  compareVat: 'brutto',
  sort: 'price-asc',
  onlyMatching: true,
  onlyAvailable: true,
  rawResults: false,
  useSynonyms: true,
  useVariants: true,
  shippingOverrides: {},
  openOffersInBrowser: true,
  resultScale: 100,
  resultView: 'list',
  startDone: false,
  countUse: true,
  countNoticeSeen: false,
};

export interface StoreUpdate {
  searchId: number;
  storeId: string;
  status: StoreStatus;
  products: Product[];
}

export type Quality = 'oryginal' | 'uzywany' | 'zamiennik';
export type ColorFamily =
  | 'czarny' | 'bialy' | 'szary' | 'srebrny' | 'niebieski' | 'zielony'
  | 'fioletowy' | 'rozowy' | 'czerwony' | 'zloty' | 'brazowy' | 'zolty';
