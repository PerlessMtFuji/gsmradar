import type { StoreAdapter } from '../core/adapter';
import { imageFromImg } from './image';
import { parsePrice } from '../shared/price';
import type { Product } from '../shared/types';

// Class names are generated utilities, so the hooks are the main landmark, the list role
// and the product link. Only the main results list uses <article role="listitem">.
const CARD = 'main#main-content article[role="listitem"]:has(a[href^="/product/"])';

const text = (el: Element | null | undefined): string => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/** magboss.pl — a JavaScript storefront; results have their own address. */
export const magboss: StoreAdapter = {
  id: 'magboss',
  name: 'MagBoss',
  homeUrl: 'https://magboss.pl/',
  loginUrl: 'https://magboss.pl/user/login',
  defaultCurrency: 'PLN',
  // Cards show an unlabelled (brutto) price and a smaller one labelled "netto"; we read the latter.
  defaultVatMode: 'netto',
  requiresLogin: false,
  selectors: {
    results: CARD,
    // The no-results box has no hook of its own: a centred message followed by a
    // "Zmień lub [wyczyść] opcje filtrowania" paragraph holding a button.
    empty: 'main#main-content .text-center > p + p:has(button)',
    // From a saved logged-in page: the account menu links to /account/orders, /account/settings…
    // Guests get a single "Moje konto" link to /account itself, and no logout link exists at all.
    loggedIn: 'a[href^="/account/"]',
  },
  // Those /account/… links sit only in the footer, which the shop draws in the browser after
  // the results (they are not in the server's page data), so they can be missing at first.
  loggedInWaitMs: 3000,
  // inDesc=true is what the shop's own search box sends.
  startSearch: (query) => ({
    kind: 'url',
    url: `https://magboss.pl/search?phrase=${encodeURIComponent(query)}&inDesc=true`,
  }),
  extract: (doc, pageUrl) =>
    [...doc.querySelectorAll(CARD)].flatMap((card): Product[] => {
      const link = card.querySelector('a[href^="/product/"]');
      const title = text(link);
      const href = link?.getAttribute('href');
      if (!title || !href) return [];

      // The main price is split over two spans and carries no VAT label; the netto price is
      // one span ending in "netto". No netto span means no price we can label, so none is read.
      const netto = [...card.querySelectorAll('span')].find((s) => /\d.*netto\s*$/i.test(text(s)));

      // In stock: a stock-level bar whose title is the label ("Dużo na stanie", "Ostatnie sztuki").
      // Out of stock: no bar, only a badge ("Czasowo niedostępny"). Other badges
      // ("Cena do negocjacji") are not about stock.
      const bar = card.querySelector('[role="progressbar"][title]');
      const badge = [...card.querySelectorAll('[data-slot="badge"]')].find((b) => /dostępn/i.test(text(b)));
      const availabilityText = bar?.getAttribute('title')?.trim() || text(badge);

      // The detail list holds "ID: 61594" and sometimes "EAN: …" / "PID: …".
      const sku = [...card.querySelectorAll('li')].map((li) => /^ID:\s*(\d+)$/.exec(text(li))?.[1]).find(Boolean);

      const imageUrl = imageFromImg(card.querySelector('img'), pageUrl);

      return [
        {
          storeId: 'magboss',
          title,
          price: parsePrice(text(netto), { currency: 'PLN', vatMode: 'netto' }),
          availabilityText,
          inStock: bar ? true : /niedostępn/i.test(availabilityText) ? false : null,
          url: new URL(href, pageUrl).href,
          ...(sku ? { sku } : {}),
          ...(imageUrl ? { imageUrl } : {}),
        },
      ];
    }),
};
