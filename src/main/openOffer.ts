import { offerTarget } from '../core/navPolicy';
import { browserUrl } from '../core/storeUrl';

/**
 * Opens a clicked offer in the user's browser or in the store's own window. Offer addresses come from shop pages, so
 * one that is not a page of the store at `homeUrl` opens nowhere. The browser gets no session data; an address that is
 * nothing without them opens in the store's window, which has that session anyway.
 */
export function openOffer(
  homeUrl: string,
  url: string,
  inBrowser: boolean,
  open: { browser(url: string): void; window(url: string): void },
): void {
  const target = offerTarget(homeUrl, url);
  if (target === null) return;
  const outside = inBrowser ? browserUrl(target) : null;
  if (outside !== null) open.browser(outside);
  else open.window(target);
}
