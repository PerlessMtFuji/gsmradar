import type { StoreAdapter } from '../core/adapter';
import { imageFromImg } from './image';
import { parsePrice } from '../shared/price';
import type { Product } from '../shared/types';

const CARD = '#js-product-list article.product-miniature';

const text = (el: Element | null): string => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/**
 * ccsonline.biz.pl — PrestaShop B2B with its own card layout (".mini-name", ".mini-price").
 * Guests can search and see product cards, but never a price. Hence requiresLogin.
 * The shop's search knows Polish names: "wyświetlacz iphone 13" finds cards, "lcd iphone 13" none.
 *
 * Everything below is read from saved pages, guest and logged-in — see docs/stores.md.
 */
export const ccsonline: StoreAdapter = {
  id: 'ccsonline',
  name: 'CCS Online',
  homeUrl: 'https://ccsonline.biz.pl/',
  loginUrl: 'https://ccsonline.biz.pl/logowanie',
  defaultCurrency: 'PLN',
  // Cards carry no netto/brutto label; the page's own settings say "display_prices_tax_incl": true,
  // and the user confirmed it on 2026-12-16 (the shop shows brutto with netto under it).
  defaultVatMode: 'brutto',
  requiresLogin: true,
  queryLang: 'pl',
  selectors: {
    results: CARD,
    empty: '#product-search-no-matches',
    loggedIn: 'a[href*="mylogout"]',
  },
  startSearch: (query) => ({
    kind: 'url',
    url: `https://ccsonline.biz.pl/szukaj?controller=search&s=${encodeURIComponent(query)}`,
  }),
  extract(doc, pageUrl) {
    return [...doc.querySelectorAll(CARD)].flatMap((card): Product[] => {
      const link = card.querySelector('.mini-name a[href]');
      const shown = text(link);
      const href = link?.getAttribute('href');
      if (!shown || !href) return [];
      // Long names are cut to "…" in the card; the picture's alt text keeps the whole name.
      const full = card.querySelector('.product-thumbnail img')?.getAttribute('alt')?.replace(/\s+/g, ' ').trim();
      const title = shown.endsWith('...') && full ? full : shown;
      const sku = text(card.querySelector('.mini-ref span'));
      const label = card.querySelector('.avail-label');
      const imageUrl = imageFromImg(card.querySelector('.product-thumbnail img'), pageUrl);
      return [
        {
          storeId: 'ccsonline',
          title,
          price: parsePrice(text(card.querySelector('.mini-price')), {
            currency: this.defaultCurrency,
            vatMode: this.defaultVatMode,
          }),
          availabilityText: text(label),
          // Green is "Dostępny", orange "Ostatnie sztuki w magazynie", red "Produkt niedostępny".
          inStock: label?.matches('.avail-label--green, .avail-label--orange')
            ? true
            : label?.matches('.avail-label--red')
              ? false
              : null,
          url: new URL(href, pageUrl).href,
          ...(sku ? { sku } : {}),
          ...(imageUrl ? { imageUrl } : {}),
        },
      ];
    });
  },
};
