import { imageFromBackground, imageFromImg } from '../adapters/image';
import { parsePrice } from '../shared/price';
import type { FieldRead, StoreRecipe } from '../shared/recipe';
import { stockFromText } from '../shared/stock';
import type { Product } from '../shared/types';
import type { StoreAdapter } from './adapter';
import { isStoreUrl } from './diagnostics';

export type CardReader = Pick<StoreRecipe, 'id' | 'homeUrl' | 'currency' | 'vatMode' | 'card' | 'fields'>;
/** `matched` counts every element that fits `card`, including those skipped for lacking a title or store address. */
export interface CardRun { products: Product[]; matched: number }

export const EMPTY_UNSURE_AFTER_MS = 4000;

const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

function pick(card: Element, selector: string): Element | null {
  return selector === '' ? card : card.querySelector(selector);
}

function read(card: Element, f: FieldRead): string {
  const el = pick(card, f.selector);
  return clean(f.attr ? el?.getAttribute(f.attr) : el?.textContent);
}

/** Reads one card the way a recipe says; null for a card without a title or store URL. */
export function readCard(card: Element, pageUrl: string, r: CardReader): Product | null {
  const title = read(card, r.fields.title);
  const href = read(card, r.fields.url);
  if (!title || !href) return null;
  let url: string;
  try {
    url = new URL(href, pageUrl).href;
  } catch {
    return null;
  }
  if (!isStoreUrl(r.homeUrl, url)) return null;

  const availability = r.fields.availability;
  const availabilityText = availability ? read(card, availability) : '';
  // A badge only unavailable products carry: a card without the element is in stock.
  const noBadge = availability?.whenAbsent === 'in-stock' && pick(card, availability.selector) === null;
  const sku = r.fields.sku ? read(card, r.fields.sku) : '';
  const image = r.fields.image;
  const imageEl = image ? pick(card, image.selector) : null;
  const imageUrl = !image ? undefined : image.from === 'img' ? imageFromImg(imageEl, pageUrl) : imageFromBackground(imageEl, pageUrl);

  return {
    storeId: r.id,
    title,
    price: parsePrice(read(card, r.fields.price), { currency: r.currency, vatMode: r.vatMode }),
    availabilityText,
    inStock: !availability ? null : noBadge ? true : stockFromText(availabilityText),
    url,
    ...(sku ? { sku } : {}),
    ...(imageUrl ? { imageUrl } : {}),
  };
}

/** Reads products out of a results page the way a recipe says. Pure; skips cards without a title and store URL. */
export function readCards(doc: Document, pageUrl: string, r: CardReader): CardRun {
  const cards = [...doc.querySelectorAll(r.card)];
  const products: Product[] = [];
  for (const card of cards) {
    const product = readCard(card, pageUrl, r);
    if (product) products.push(product);
  }
  return { products, matched: cards.length };
}

/** Turns a taught store into the adapter the search engine runs. */
/** `userAdded: false` marks a store shipped with the program (default: taught by the user). */
export function adapterFromRecipe(r: StoreRecipe, o: { userAdded?: boolean } = {}): StoreAdapter {
  const { search, login } = r;
  return {
    id: r.id,
    name: r.name,
    homeUrl: r.homeUrl,
    loginUrl: r.loginUrl,
    defaultCurrency: r.currency,
    defaultVatMode: r.vatMode,
    requiresLogin: login.mode === 'detected' ? login.requiresLogin : false,
    selectors: {
      results: r.card,
      ...('selector' in r.empty ? { empty: r.empty.selector } : {}),
      loggedIn: login.mode === 'detected' ? login.selector : ':not(*)',
    },
    ...(login.mode === 'detected' ? { loggedInWaitMs: 2000 } : { loginCheck: login.mode }),
    ...('unsure' in r.empty ? { emptyUnsureAfterMs: EMPTY_UNSURE_AFTER_MS } : {}),
    userAdded: o.userAdded ?? true,
    expectedPriceRate: r.priceRate,
    ...(r.shipping ? { shipping: r.shipping } : {}),
    ...(r.queryLang ? { queryLang: r.queryLang } : {}),
    ...(r.pageLang ? { pageLang: r.pageLang } : {}),
    startSearch: (query) =>
      search.kind === 'url'
        ? { kind: 'url', url: search.template.replace('{query}', () => encodeURIComponent(query)) }
        : {
            kind: 'form',
            url: search.url,
            inputSelector: search.inputSelector,
            ...(search.submitSelector ? { submitSelector: search.submitSelector } : {}),
            query,
          },
    extract: (doc, pageUrl) => readCards(doc, pageUrl, r).products,
  };
}
