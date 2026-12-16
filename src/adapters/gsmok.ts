import type { StoreAdapter } from '../core/adapter';
import { imageFromImg } from './image';
import { parsePrice } from '../shared/price';
import type { Product } from '../shared/types';

// Older layout: cards are direct children of #products-list. Since 2026-12 the list is drawn
// client-side (Typesense/InstantSearch): div.ais-Hits > ol > li.ais-Hits-item > li.product-block.
// That nested <li> exists only in the live page; a saved copy, once re-read, flattens it into
// siblings, so the selector must not depend on the exact depth.
const CARD = '#products-list li.product-block';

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
  // Read from the shop's public shipping page on 2026-12-10. The amounts there carry no netto/brutto label;
  // they are assumed brutto.
  shipping: {
    currency: 'PLN',
    vat: 'brutto',
    freeFrom: 59,
    freeNote: 'od 59 zł: InPost Paczkomat i Orlen Paczka; DPD punkty od 99 zł; DHL BOX i InPost Kurier od 250 zł; kurierzy DHL/DPD/GLS od 500 zł',
    methods: [
      { label: 'Orlen Paczka', cost: 8 },
      { label: 'DPD Automaty i Punkty Odbioru', cost: 10 },
      { label: 'InPost Paczkomat', cost: 12 },
      { label: 'DHL Automaty BOX', cost: 14 },
      { label: 'InPost Kurier', cost: 14 },
      { label: 'GLS Kurier', cost: 15 },
      { label: 'DHL Kurier', cost: 16 },
      { label: 'DPD Kurier', cost: 16 },
    ],
    checkedAt: '2026-12-10',
    sourceUrl: 'https://gsmok.pl/koszty-wysylki-im24-is36',
  },
  selectors: {
    results: CARD,
    // The "Brak wyników" box carries no class of its own, only layout utilities. The new layout draws it
    // inside .ais-Hits--empty; we wait for the box itself (it quotes the query, so results have arrived).
    empty:
      'section.category-right > div.bg-light.p-5.text-center, #products-list > .ais-Hits--empty > div.bg-light.p-5.text-center',
    // Logged in: `<a href="logout">Wyloguj się</a>` (checked on pages saved 2026-12-07 and 2026-12-16); guests have none.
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
      const title = text(card.querySelector('h3.title, h3.product-title')) || text(link);
      const href = link?.getAttribute('href');
      if (!title || !href) return [];

      // Cards show no stock label when available; only data-availability says so ("1"/"0").
      const availability = card.dataset.availability;
      const sku = card.dataset.product;
      // The new layout's <img> holds only the placeholder; the picture is in <source srcset>.
      const imageUrl =
        imageFromImg(card.querySelector('img.p-2'), pageUrl) ??
        imageFromImg(card.querySelector('picture source[srcset]'), pageUrl);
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
