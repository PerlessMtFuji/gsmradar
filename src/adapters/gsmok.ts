import type { StoreAdapter } from '../core/adapter';
import { imageFromImg } from './image';
import { parsePrice } from '../shared/price';
import type { Product } from '../shared/types';

const CARD = '#products-list > li.product-block';

const text = (el: Element | null): string => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/** gsmok.pl — search is a POST form on the home page. */
export const gsmok: StoreAdapter = {
  id: 'gsmok',
  name: 'GSMOK',
  homeUrl: 'https://gsmok.pl/',
  loginUrl: 'https://gsmok.pl/login',
  defaultCurrency: 'PLN',
  // Every card labels its prices "Netto" and "Brutto"; we read the one labelled Netto.
  defaultVatMode: 'netto',
  requiresLogin: false,
  selectors: {
    results: CARD,
    // The "Brak wyników" box carries no class of its own, only layout utilities.
    empty: 'section.category-right > div.bg-light.p-5.text-center',
    // Guess, not verified with an account: guests get no logout link anywhere on the page.
    loggedIn: 'a[href*="logout"], a[href*="wyloguj"]',
  },
  startSearch: (query) => ({
    kind: 'form',
    url: 'https://gsmok.pl/',
    inputSelector: 'input[name="search_phrase"]',
    submitSelector: '[name="submit_search"]',
    query,
  }),
  extract: (doc, pageUrl) =>
    [...doc.querySelectorAll<HTMLElement>(CARD)].flatMap((card): Product[] => {
      const link = card.querySelector('.product-block-left a[href]');
      const title = text(card.querySelector('h3.title')) || text(link);
      const href = link?.getAttribute('href');
      if (!title || !href) return [];

      // Cards show no stock label when available; only data-availability says so ("1"/"0").
      const availability = card.dataset.availability;
      const sku = card.dataset.product;
      const imageUrl = imageFromImg(card.querySelector('img.p-2'), pageUrl);
      return [
        {
          storeId: 'gsmok',
          title,
          // ".prices" also holds the brutto and B2B columns; only ".netto" is the price we want.
          price: parsePrice(text(card.querySelector('.prices .netto')), { currency: 'PLN', vatMode: 'netto' }),
          availabilityText: text(card.querySelector('.buy p')),
          inStock: availability === '1' ? true : availability === '0' ? false : null,
          url: new URL(href, pageUrl).href,
          ...(sku ? { sku } : {}),
          ...(imageUrl ? { imageUrl } : {}),
        },
      ];
    }),
};
