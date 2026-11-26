import type { StoreAdapter } from '../core/adapter';
import { parsePrice } from '../shared/price';
import type { Product } from '../shared/types';

const CARD = '#js-product-list article.product-miniature';

const text = (el: Element | null): string => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/**
 * ccsonline.biz.pl — PrestaShop B2B. Guests can open the search page but the catalogue is
 * hidden from them: every search says "Brak wyników wyszukiwania". Hence requiresLogin.
 *
 * Product markup below is the stock PrestaShop layout and has NOT been checked against a
 * logged-in page yet (no account at build time) — see docs/stores.md.
 */
export const ccsonline: StoreAdapter = {
  id: 'ccsonline',
  name: 'CCS Online',
  homeUrl: 'https://ccsonline.biz.pl/',
  loginUrl: 'https://ccsonline.biz.pl/logowanie',
  defaultCurrency: 'PLN',
  defaultVatMode: 'nieznane',
  requiresLogin: true,
  selectors: {
    results: CARD,
    empty: '#product-search-no-matches',
    loggedIn: 'a.logout, a[href*="mylogout"]',
  },
  startSearch: (query) => ({
    kind: 'url',
    url: `https://ccsonline.biz.pl/szukaj?controller=search&s=${encodeURIComponent(query)}`,
  }),
  extract: (doc, pageUrl) =>
    [...doc.querySelectorAll(CARD)].flatMap((card): Product[] => {
      const link = card.querySelector('.product-title a[href]');
      const title = text(link);
      const href = link?.getAttribute('href');
      if (!title || !href) return [];
      return [
        {
          storeId: 'ccsonline',
          title,
          // ".price" is the current price; the crossed-out one is ".regular-price".
          price: parsePrice(text(card.querySelector('.product-price-and-shipping .price')), {
            currency: 'PLN',
            vatMode: 'nieznane',
          }),
          availabilityText: text(card.querySelector('.product-availability')),
          inStock: null,
          url: new URL(href, pageUrl).href,
        },
      ];
    }),
};
