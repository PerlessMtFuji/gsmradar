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
  timeoutMs: number;
  compareVat: 'netto' | 'brutto';
  sort: SortKey;
  availableFirst: boolean;
  /** Shipping typed in by the user, by store id. */
  shippingOverrides: Record<string, ShippingOverride>;
  /** A clicked offer opens in the user's default browser (where they are logged in to buy) instead of the store's window. */
  openOffersInBrowser: boolean;
  /** The size of the offers in the results, in percent: text and pictures alike. */
  resultScale: number;
  resultView: ResultView;
}

export const DEFAULT_SETTINGS: Settings = {
  enabledStores: [],
  timeoutMs: 15000,
  compareVat: 'brutto',
  sort: 'price-asc',
  availableFirst: true,
  shippingOverrides: {},
  openOffersInBrowser: true,
  resultScale: 100,
  resultView: 'list',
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
