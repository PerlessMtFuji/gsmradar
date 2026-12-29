import { offerTarget } from '../core/navPolicy';

/**
 * Opens a clicked offer in the user's browser or in the store's own window. Offer addresses come from shop pages, so
 * one that is not a page of the store at `homeUrl` opens nowhere.
 */
export function openOffer(
  homeUrl: string,
  url: string,
  inBrowser: boolean,
  open: { browser(url: string): void; window(url: string): void },
): void {
  const target = offerTarget(homeUrl, url);
  if (target === null) return;
  if (inBrowser) open.browser(target);
  else open.window(target);
}
