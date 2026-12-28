import { imageFromBackground, imageFromImg } from '../adapters/image';
import { parsePrice } from '../shared/price';
import type { AvailabilityRead, FieldRead, RecipeFields, StoreRecipe } from '../shared/recipe';
import { stockFromText } from '../shared/stock';
import type { Product } from '../shared/types';
import type { SearchStart, StoreAdapter } from './adapter';
import { isStoreUrl } from './diagnostics';
import { RETEACH_MESSAGE } from './runner';

export type CardReader = Pick<StoreRecipe, 'id' | 'homeUrl' | 'currency' | 'vatMode' | 'card' | 'fields' | 'productPage'>;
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
  return readProduct(card, read(card, r.fields.url), r.fields, pageUrl, r);
}

/** The number of pieces a card holds, in words; '' when it holds none. */
function piecesText(card: Element, { count }: AvailabilityRead): string {
  const pieces = count ? read(card, count) : '';
  if (!/^[1-9]\d*$/.test(pieces)) return '';
  return Number(pieces) <= (count?.lastUpTo ?? 0) ? `Ostatnie sztuki: ${pieces} szt.` : `${pieces} szt.`;
}

function readProduct(card: Element, href: string, fields: Omit<RecipeFields, 'url'>, pageUrl: string, r: CardReader): Product | null {
  const title = read(card, fields.title);
  if (!title || !href) return null;
  let url: string;
  try {
    url = new URL(href, pageUrl).href;
  } catch {
    return null;
  }
  if (!isStoreUrl(r.homeUrl, url)) return null;

  const availability = fields.availability;
  // A badge only unavailable products carry: a card without the element is in stock.
  const noBadge = availability?.whenAbsent === 'in-stock' && pick(card, availability.selector) === null;
  const availabilityText = !availability ? '' : read(card, availability) || piecesText(card, availability);
  const sku = fields.sku ? read(card, fields.sku) : '';
  const image = fields.image;
  const imageEl = image ? pick(card, image.selector) : null;
  const imageUrl = !image ? undefined : image.from === 'img' ? imageFromImg(imageEl, pageUrl) : imageFromBackground(imageEl, pageUrl);

  return {
    storeId: r.id,
    title,
    price: parsePrice(read(card, fields.price), { currency: r.currency, vatMode: r.vatMode }),
    availabilityText,
    inStock: !availability ? null : noBadge ? true : stockFromText(availabilityText),
    url,
    ...(sku ? { sku } : {}),
    ...(imageUrl ? { imageUrl } : {}),
  };
}

/** Reads products out of a results page the way a recipe says. Pure; skips cards without a title and store URL. */
export function readCards(doc: Document, pageUrl: string, r: CardReader): CardRun {
  // The search led straight to a product: that product is the one result, whatever else its page recommends.
  const own = r.productPage ? doc.querySelector(r.productPage.card) : null;
  if (own && r.productPage) {
    const product = readProduct(own, pageUrl, r.productPage.fields, pageUrl, r);
    return { products: product ? [product] : [], matched: 1 };
  }
  const cards = [...doc.querySelectorAll(r.card)];
  const products: Product[] = [];
  for (const card of cards) {
    const product = readCard(card, pageUrl, r);
    if (product) products.push(product);
  }
  return { products, matched: cards.length };
}

function searchStart(search: StoreRecipe['search'], query: string): SearchStart {
  switch (search.kind) {
    case 'url':
      return { kind: 'url', url: search.template.replace('{query}', () => encodeURIComponent(query)) };
    case 'form':
      return {
        kind: 'form',
        url: search.url,
        inputSelector: search.inputSelector,
        ...(search.submitSelector ? { submitSelector: search.submitSelector } : {}),
        query,
      };
    case 'relearn':
      throw new Error(RETEACH_MESSAGE);
  }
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
      results: r.productPage ? `${r.card}, ${r.productPage.card}` : r.card,
      ...('selector' in r.empty ? { empty: r.empty.selector } : {}),
      loggedIn: login.mode === 'detected' ? login.selector : ':not(*)',
    },
    ...(login.mode === 'detected' ? { loggedInWaitMs: 2000 } : { loginCheck: login.mode }),
    ...(search.kind === 'relearn' ? { needsReteach: true } : {}),
    ...('unsure' in r.empty ? { emptyUnsureAfterMs: EMPTY_UNSURE_AFTER_MS } : {}),
    userAdded: o.userAdded ?? true,
    expectedPriceRate: r.priceRate,
    ...(r.shipping ? { shipping: r.shipping } : {}),
    ...(r.queryLang ? { queryLang: r.queryLang } : {}),
    ...(r.pageLang ? { pageLang: r.pageLang } : {}),
    startSearch: (query) => searchStart(search, query),
    extract: (doc, pageUrl) => readCards(doc, pageUrl, r).products,
  };
}
