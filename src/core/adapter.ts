import type { QueryLang, ShippingInfo } from '../shared/shipping';
import type { Currency, PageLang, Product, VatMode } from '../shared/types';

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
  /** False when guests get results without prices. */
  guestPrices?: false;
  selectors: {
    /** Present once the product list has rendered. */
    results: string;
    /** Present when the store says there are no results; absent when the recipe cannot name one. */
    empty?: string;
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
  /** True for a store the user taught the program (as opposed to a built-in adapter). */
  userAdded?: boolean;
  /** Absent = check `selectors.loggedIn`. 'none': the store has no login. 'unknown': we cannot tell. */
  loginCheck?: 'none' | 'unknown';
  /** Set: the store cannot be searched until the user teaches it again. */
  needsReteach?: true;
  /** Set: page loaded and this many ms without cards or anything recognised = "nothing found or the page changed". */
  emptyUnsureAfterMs?: number;
  /**
   * For a shop whose page loads first and only then asks for the results: the address of that request, as a pattern for
   * Electron's webRequest. Without it such a page passes for a loaded one with nothing on it, or for "no results".
   */
  resultsRequest?: string;
  /** Share of cards with an amount, measured when the store was taught. */
  expectedPriceRate?: number;
  /** What the store charges for delivery, as last checked. */
  shipping?: ShippingInfo;
  /** Language of the words the store's search understands; absent = not known. */
  queryLang?: QueryLang;
  /** Language the store's pages are asked for; absent = Polish. Set to 'en' for a store read from its English pages. */
  pageLang?: PageLang;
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
