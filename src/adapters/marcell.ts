import type { StoreAdapter } from '../core/adapter';
import { imageFromImg } from './image';
import { parsePrice } from '../shared/price';
import type { Product } from '../shared/types';

const text = (el: Element | null): string => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/** mar-cell.pl — PrestaShop (customised "classic" theme), open to guests. */
export const marcell: StoreAdapter = {
  id: 'marcell',
  name: 'Mar-Cell',
  homeUrl: 'https://mar-cell.pl/',
  // The header's "Zaloguj się" link points here; guests are sent on to the login form.
  loginUrl: 'https://mar-cell.pl/moje-konto',
  defaultCurrency: 'PLN',
  // Every card labels its main price "cena brutto:".
  defaultVatMode: 'brutto',
  requiresLogin: false,
  // Read from the shop's public shipping page on 2026-12-10.
  shipping: {
    currency: 'PLN',
    vat: 'brutto',
    freeFrom: 199,
    methods: [
      { label: 'InPost Paczkomat', cost: 12.99 },
      { label: 'Kurier DHL / GLS', cost: 15.99 },
      { label: 'Kurier InPost', cost: 15.99 },
    ],
    checkedAt: '2026-12-10',
    sourceUrl: 'https://mar-cell.pl/content/1-wysylka-i-zwroty',
  },
  selectors: {
    // The no-results page renders inside #js-product-list too, so the container alone is not enough.
    results: '#js-product-list article.product-miniature',
    empty: '#js-product-list .page-not-found',
    // Classic-theme logout link; checked on a logged-in page saved 2026-12-16.
    loggedIn: '.user-info a.logout, a[href*="mylogout"]',
  },
  startSearch: (query) => ({
    kind: 'url',
    url: `https://mar-cell.pl/szukaj?controller=search&s=${encodeURIComponent(query)}`,
  }),
  extract(doc, pageUrl) {
    const products: Product[] = [];
    for (const card of doc.querySelectorAll('#js-product-list article.product-miniature')) {
      const link = card.querySelector('.product-title a');
      const href = link?.getAttribute('href');
      if (!link || !href) continue;

      // ".price" holds "cena brutto: 179,00 zł"; the netto twin lives in a separate ".pricenetto".
      const price = parsePrice(text(card.querySelector('.product-price-and-shipping .price')), {
        currency: this.defaultCurrency,
        vatMode: this.defaultVatMode,
      });

      // The stock label is empty for normally available items ("brak" / "Ostatnie szt." otherwise),
      // so fall back to the hidden "qtya" input, which carries the orderable quantity.
      const availability = card.querySelector('#product-availability');
      const qty = Number.parseInt(card.querySelector('input[name="qtya"]')?.getAttribute('value') ?? '', 10);
      let inStock: boolean | null = null;
      if (availability?.querySelector('.brak')) inStock = false;
      else if (Number.isFinite(qty)) inStock = qty > 0;

      const sku = text(card.querySelector('.produktsymbol'));
      const imageUrl = imageFromImg(card.querySelector('img'), pageUrl);
      products.push({
        storeId: this.id,
        title: text(link),
        price,
        // "Ostatnie szt." is prefixed with a Material Icons glyph (private-use character).
        availabilityText: text(availability).replace(/[-]/g, '').trim(),
        inStock,
        url: new URL(href, pageUrl).href,
        ...(sku ? { sku } : {}),
        ...(imageUrl ? { imageUrl } : {}),
      });
    }
    return products;
  },
};
