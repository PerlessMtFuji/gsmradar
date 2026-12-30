import type { StoreAdapter } from '../core/adapter';
import { imageFromBackground } from './image';
import { parsePrice } from '../shared/price';
import type { Product } from '../shared/types';

// Search results open in an overlay under the header search bar. Scoping to that overlay keeps
// out the home-page teasers, which are "article.view-tile" built from the same parts.
const CARD = '.fulltext-search-container article.view-list';

const text = (el: Element | null): string => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

const stockFromLabel = (label: string): boolean | null =>
  /^w magazynie/i.test(label) ? true : /^brak/i.test(label) ? false : null;

/**
 * Guests get one status per card ("W magazynie"). Logged in, there is one per warehouse, each
 * with a place ("PL", "NL") and the visible text cut down to a piece count; the full label
 * ("W magazynie (na wyczerpaniu) (3)") stays in the tooltip.
 */
function readStock(card: Element): { availabilityText: string; inStock: boolean | null } {
  const items = [...card.querySelectorAll('.article-status .status-item')].map((item) => {
    const shown = text(item.querySelector('.text'));
    const place = text(item.querySelector('.location'));
    const label = item.querySelector('.color')?.getAttribute('title')?.trim() || shown;
    return { shown: place ? `${place}: ${shown}` : shown, stock: stockFromLabel(label) };
  });
  const stocks = items.map((i) => i.stock);
  return {
    availabilityText: items.map((i) => i.shown).join(', '),
    inStock: stocks.includes(true) ? true : stocks.length > 0 && stocks.every((s) => s === false) ? false : null,
  };
}

/**
 * Logged in, a card shows the price twice, "266,75 zł brutto" and "216,87 zł netto", sometimes
 * each with a crossed-out old price before it. We read the current brutto one, the figure a
 * repair is quoted in; netto is the fallback. Guests get an
 * empty price element (a lone &nbsp;), which parses to text '' and no amount.
 */
function readPrice(card: Element): ReturnType<typeof parsePrice> {
  const gross = card.querySelector('.article-price .gross.price');
  if (gross) return parsePrice(`${text(gross)} brutto`, { currency: 'PLN', vatMode: 'brutto' });
  const net = card.querySelector('.article-price .net.price');
  if (net) return parsePrice(`${text(net)} netto`, { currency: 'PLN', vatMode: 'netto' });
  return parsePrice(text(card.querySelector('.article-price')), { currency: 'EUR', vatMode: 'nieznane' });
}

/** mobileparts.shop — a single-page app; results render in place, the address does not change. */
export const mobileparts: StoreAdapter = {
  id: 'mobileparts',
  name: 'Mobileparts',
  homeUrl: 'https://www.mobileparts.shop/pl',
  // Login is a pop-up opened by the header "Zaloguj się" toggle; the page has no login address.
  loginUrl: 'https://www.mobileparts.shop/pl',
  // The header currency switch shows EUR and teaser prices use "€". Nothing on the page says netto or brutto.
  defaultCurrency: 'EUR',
  defaultVatMode: 'nieznane',
  requiresLogin: false,
  guestPrices: false,
  queryLang: 'en',
  // When it fails the page says "Nie znaleziono żadnych artykułów.", the same as when there are none.
  resultsRequest: 'https://www.mobileparts.shop/api/catalog/*/articles/fulltext*',
  selectors: {
    results: CARD,
    // "Nie znaleziono żadnych artykułów." sits in the only class-less child of the results box.
    empty: '.fulltext-search-container .results-container > div:not([class])',
    // From a saved logged-in page: the account menu gains the class and shows the first name.
    loggedIn: '.account-menu-container.logged-in',
  },
  // The search box is not inside a form; the page reacts to typing and Enter.
  startSearch: (query) => ({
    kind: 'form',
    url: 'https://www.mobileparts.shop/pl',
    inputSelector: '.search-bar .search-textbox input',
    query,
  }),
  extract: (doc, pageUrl) =>
    [...doc.querySelectorAll('article.view-list')].flatMap((card): Product[] => {
      const titleLink = card.querySelector('a.article-title');
      const number = card.querySelector('a.number');
      const title = text(titleLink);
      const href = (titleLink ?? number)?.getAttribute('href');
      if (!title || !href) return [];

      const sku = text(number);
      const imageUrl = imageFromBackground(card.querySelector('a.article-media'), pageUrl);
      return [
        {
          storeId: 'mobileparts',
          title,
          price: readPrice(card),
          ...readStock(card),
          // Hrefs hold Polish letters and apostrophes; URL() resolves and encodes them.
          url: new URL(href, pageUrl).href,
          ...(sku ? { sku } : {}),
          ...(imageUrl ? { imageUrl } : {}),
        },
      ];
    }),
};
