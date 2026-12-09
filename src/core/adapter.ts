import type { Currency, Product, VatMode } from '../shared/types';

/** How to get a store to show search results for a query. */
export type SearchStart =
  | { kind: 'url'; url: string }
  /** Load `url`, type the query into `inputSelector`, then click `submitSelector` (or submit the input's form). */
  | { kind: 'form'; url: string; inputSelector: string; submitSelector?: string; query: string };

/** Everything the program knows about one wholesaler. Adding a store means adding one of these. */
export interface StoreAdapter {
  id: string;
  name: string;
  homeUrl: string;
  loginUrl: string;
  defaultCurrency: Currency;
  defaultVatMode: VatMode;
  /** True when the store shows nothing useful to guests. */
  requiresLogin: boolean;
  selectors: {
    /** Present once the product list has rendered. */
    results: string;
    /** Present when the store says there are no results. */
    empty: string;
    /** Present when the store sent us to its login page instead of results. */
    loginPage?: string;
    /** Present only for a logged-in session. */
    loggedIn: string;
    /** Store-specific bot check, in addition to CHALLENGE_SELECTORS. */
    challenge?: string;
  };
  /**
   * How long to keep looking for `selectors.loggedIn` after the results showed without it,
   * for shops that draw their account links in the browser after the page loads.
   */
  loggedInWaitMs?: number;
  startSearch(query: string): SearchStart;
  /** Pure: reads products out of a results page. URLs must be absolute. */
  extract(doc: Document, pageUrl: string): Product[];
}

/** Bot-check pages that look the same on every store (Cloudflare). */
export const CHALLENGE_SELECTORS = [
  '#challenge-form',
  '#challenge-running',
  'iframe[src*="challenges.cloudflare.com"]',
];
