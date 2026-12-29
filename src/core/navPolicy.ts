// Where the pages of a store may go in the program's windows.
import { isStoreUrl } from './diagnostics';
import { secureStoreUrl } from './storeUrl';

export type NavDecision =
  | { go: 'allow' }
  /** A page of the store over http: `url` is the same page over https. */
  | { go: 'upgrade'; url: string }
  /** Another site over https: only the user can say whether it may be opened. */
  | { go: 'ask'; host: string }
  | { go: 'block' };

/** `approved` holds the origins the user let this store go to. */
export function decideNavigation(homeUrl: string, approved: ReadonlySet<string>, url: string): NavDecision {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { go: 'block' };
  }
  if (u.protocol === 'https:') return isStoreUrl(homeUrl, url) || approved.has(u.origin) ? { go: 'allow' } : { go: 'ask', host: u.host };
  const secure = secureStoreUrl(homeUrl, url);
  return secure === null ? { go: 'block' } : { go: 'upgrade', url: secure };
}

/** What the user reads when a store's page wanted to go to another site and was not let through. */
export const movedMessage = (host: string): string => `hurtownia przeniosła się na inny adres: ${host}`;

/**
 * Whether the program may write the reason for a refusal in the document shown at `url`, of the origin `origin`: only in
 * a page of the store, also one that did not open, and in an empty window, which has no address. An origin that says
 * nothing (`null`) is no proof: a page of another site may have one too.
 */
export const mayExplain = (homeUrl: string, origin: string, url: string): boolean =>
  url === '' ? !/^https?:/.test(origin) : isStoreUrl(homeUrl, url);

/**
 * The address a clicked offer opens at, over https; null when it opens nowhere.
 * Offer addresses come from shop pages, so only a web page of the store itself is ever opened.
 */
export function offerTarget(homeUrl: string, url: string): string | null {
  return secureStoreUrl(homeUrl, url);
}
