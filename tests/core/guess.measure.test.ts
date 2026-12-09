// The wizard's decision gate: how often does the card guesser get a store right on its own, measured against
// the hand-written adapters on the six saved store pages. See docs/superpowers/specs/2026-12-09-kreator-hurtowni-design.md,
// "Etapy" point 1. Nothing here may tune the guesser to these stores; the per-store constants below only say
// where the adapter's own elements are (what a user would click) and where a card's second labelled price is.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { ccsonline } from '../../src/adapters/ccsonline';
import { gsmok } from '../../src/adapters/gsmok';
import { magboss } from '../../src/adapters/magboss';
import { marcell } from '../../src/adapters/marcell';
import { mobileparts } from '../../src/adapters/mobileparts';
import { mobilesentrix } from '../../src/adapters/mobilesentrix';
import type { StoreAdapter } from '../../src/core/adapter';
import { cardFromPicks, fieldFromPick, guessCards } from '../../src/core/guess';
import { type CardReader, readCards } from '../../src/core/recipeAdapter';
import { parsePrice } from '../../src/shared/price';
import type { FieldRead } from '../../src/shared/recipe';
import type { Product } from '../../src/shared/types';
import { loadFixture } from '../adapters/contract';

const MIN_SHARE = 0.9;
const PRICE_DEFAULTS = { currency: 'PLN', vatMode: 'nieznane' } as const;
const PREFER = { preferVat: 'brutto' } as const;

const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();

type Find = string | ((card: Element) => Element | null);

/** Where the adapter's own elements are: what a user would click when the guess gets a field wrong. */
interface Picks { card: string; title: Find; url: Find; price: Find }

interface Page { file: string; url: string; minCards?: number }

interface Case {
  name: string;
  adapter: StoreAdapter;
  query: string;
  cards: Page;
  /** The page prices are judged on, when it is not `cards` (guests see no prices there). */
  price?: Page;
  picks: Picks;
  /** Stores labelling both prices on the card: the other labelled price, also accepted with the right VAT label. */
  second?: { selector: string; vat: 'netto' | 'brutto' };
}

const find = (card: Element, f: Find): Element | null => (typeof f === 'string' ? card.querySelector(f) : f(card));

const QUERY = 'lcd iphone 13';
const FX = 'tests/fixtures';

const CASES: Case[] = [
  {
    name: 'marcell',
    adapter: marcell,
    query: QUERY,
    cards: { file: `${FX}/marcell/lcd-iphone-13.html`, url: marcell.homeUrl },
    picks: {
      card: '#js-product-list article.product-miniature',
      title: '.product-title a',
      url: '.product-title a',
      price: '.product-price-and-shipping .price',
    },
    // "cena brutto: 179,00 zł" (the adapter's) and "cena netto: 145.53 zł".
    second: { selector: '.product-price-and-shipping .pricenetto', vat: 'netto' },
  },
  {
    name: 'gsmok',
    adapter: gsmok,
    query: QUERY,
    cards: { file: `${FX}/gsmok/lcd-iphone-13.html`, url: 'https://gsmok.pl/search' },
    picks: {
      card: '#products-list li.product-block',
      title: 'h3.title, h3.product-title',
      url: '.product-block-left a[href]',
      price: '.prices .netto',
    },
    // "Netto 73.57 zł" (the adapter's) and "Brutto 90.49 zł"; the first .brutto is the regular one, not B2B.
    second: { selector: '.prices .brutto', vat: 'brutto' },
  },
  {
    name: 'mobilesentrix',
    adapter: mobilesentrix,
    query: QUERY,
    cards: { file: `${FX}/mobilesentrix/lcd-iphone-13.html`, url: mobilesentrix.homeUrl },
    picks: {
      card: '.category-products .products-grid > li.item',
      title: '.product-name',
      url: 'a.product-image[href]',
      price: (c) => c.querySelector('.regular-price .price-info-span') ?? c.querySelector('.price-box'),
    },
  },
  {
    name: 'magboss',
    adapter: magboss,
    query: QUERY,
    cards: { file: `${FX}/magboss/lcd-iphone-13.html`, url: 'https://magboss.pl/search?phrase=lcd%20iphone%2013&inDesc=true' },
    picks: {
      card: 'main#main-content article[role="listitem"]:has(a[href^="/product/"])',
      title: 'a[href^="/product/"]',
      url: 'a[href^="/product/"]',
      price: (c) => [...c.querySelectorAll('span')].find((s) => /\d.*netto\s*$/i.test(clean(s.textContent))) ?? null,
    },
  },
  {
    name: 'mobileparts',
    adapter: mobileparts,
    query: QUERY,
    cards: { file: `${FX}/mobileparts/lcd-iphone-13.html`, url: 'https://www.mobileparts.shop/pl' },
    price: { file: `${FX}/mobileparts/logged-in-results.html`, url: 'https://www.mobileparts.shop/pl', minCards: 2 },
    picks: {
      card: 'article.view-list',
      title: 'a.article-title',
      url: 'a.article-title',
      price: '.article-price .gross.price',
    },
    // "246,00 zł" + "brutto" (the adapter's) and "200,00 zł" + "netto".
    second: { selector: '.article-price .net.price', vat: 'netto' },
  },
  {
    name: 'ccsonline',
    adapter: ccsonline,
    query: 'wyświetlacz iphone 13',
    cards: {
      file: `${FX}/ccsonline/guest-results.html`,
      url: 'https://ccsonline.biz.pl/szukaj?controller=search&s=wy%C5%9Bwietlacz%20iphone%2013',
    },
    // The file holds three cards.
    price: { file: `${FX}/ccsonline/logged-in-results.html`, url: 'https://ccsonline.biz.pl/szukaj?controller=search&s=lcd', minCards: 3 },
    picks: {
      card: '#js-product-list article.product-miniature',
      title: '.mini-name a[href]',
      url: '.mini-name a[href]',
      price: '.mini-price',
    },
  },
];

// ---------------------------------------------------------------------------------------------------------
// Judging one reader against the adapter

interface Reading { reader: CardReader; vat: 'netto' | 'brutto' | null }

interface Verdict {
  read: number;
  expected: number;
  urls: boolean;
  names: boolean;
  /** null when the adapter reads no amount on this page (prices are judged on another one). */
  prices: boolean | null;
}

const sameName = (c: Case, adapterTitle: string, read: string): boolean =>
  c.name === 'ccsonline' ? read !== '' && adapterTitle.startsWith(read.replace(/\.\.\.$/, '')) : adapterTitle === read;

function readWith(doc: Document, url: string, r: Reading): Product[] {
  try {
    return readCards(doc, url, r.reader).products;
  } catch {
    return []; // a selector jsdom cannot parse reads nothing
  }
}

/** Adapter cards by address, for reading the second labelled price out of the very card the adapter read. */
function adapterCards(doc: Document, url: string, c: Case): Map<string, Element> {
  const byUrl = new Map<string, Element>();
  for (const card of Array.from(doc.querySelectorAll(c.picks.card))) {
    const href = find(card, c.picks.url)?.getAttribute('href');
    if (!href) continue;
    const abs = new URL(href, url).href;
    if (!byUrl.has(abs)) byUrl.set(abs, card);
  }
  return byUrl;
}

function judge(doc: Document, page: Page, c: Case, r: Reading | null): Verdict {
  const expected = c.adapter.extract(doc, page.url);
  const read = r ? readWith(doc, page.url, r) : [];
  const byUrl = new Map<string, Product>();
  for (const p of read) if (!byUrl.has(p.url)) byUrl.set(p.url, p);

  const want = new Set(expected.map((p) => p.url));
  const urls = want.size === byUrl.size && [...want].every((u) => byUrl.has(u));
  const names = expected.length > 0 && expected.filter((p) => sameName(c, p.title, byUrl.get(p.url)?.title ?? '')).length >= MIN_SHARE * expected.length;

  const priced = expected.filter((p) => p.price.amount !== null);
  let prices: boolean | null = null;
  if (priced.length > 0) {
    const cards = adapterCards(doc, page.url, c);
    const agree = priced.filter((p) => {
      const amount = byUrl.get(p.url)?.price.amount ?? null;
      if (amount === null) return false;
      if (amount === p.price.amount) return true;
      if (!c.second || r?.vat !== c.second.vat) return false;
      const card = cards.get(p.url);
      const other = card ? parsePrice(clean(card.querySelector(c.second.selector)?.textContent), PRICE_DEFAULTS).amount : null;
      return other !== null && amount === other;
    });
    prices = agree.length >= MIN_SHARE * priced.length;
  }
  return { read: read.length, expected: expected.length, urls, names, prices };
}

// ---------------------------------------------------------------------------------------------------------
// The guess, and the guess corrected the way a user would

function firstProposal(doc: Document, page: Page, c: Case): Reading | null {
  const g = guessCards(doc, page.url, c.query, { ...PREFER, ...(page.minCards ? { minCards: page.minCards } : {}) })[0];
  if (!g) return null;
  const price = g.prices[0];
  return {
    reader: {
      id: c.name,
      homeUrl: c.adapter.homeUrl,
      ...PRICE_DEFAULTS,
      card: g.card,
      fields: { ...g.fields, price: price?.read ?? { selector: '' } },
    },
    vat: price?.vat ?? null,
  };
}

/** The first and second adapter cards' elements, found with the adapter's selectors (what the user clicks). */
function clicked(doc: Document, c: Case, f: Find): [Element | null, Element | null] {
  const [a, b] = Array.from(doc.querySelectorAll(c.picks.card));
  return [a ? find(a, f) : null, b ? find(b, f) : null];
}

/** Replaces what failed with `cardFromPicks` / `fieldFromPick` on the adapter's first (and second) card. */
function afterPicks(doc: Document, page: Page, c: Case, first: Reading | null): Reading | null {
  let r: Reading = first ?? {
    reader: {
      id: c.name,
      homeUrl: c.adapter.homeUrl,
      ...PRICE_DEFAULTS,
      card: ':not(*)',
      fields: { title: { selector: '' }, url: { selector: '', attr: 'href' }, price: { selector: '' } },
    },
    vat: null,
  };
  const withField = (key: 'title' | 'url' | 'price', f: FieldRead | null): Reading =>
    f ? { reader: { ...r.reader, fields: { ...r.reader.fields, [key]: key === 'url' ? { ...f, attr: 'href' } : f } }, vat: key === 'price' ? null : r.vat } : r;
  const pickField = (key: 'title' | 'url' | 'price', what: Find): FieldRead | null => {
    const [el] = clicked(doc, c, what);
    return el ? fieldFromPick(doc, r.reader.card, el) : null;
  };

  let v = judge(doc, page, c, r);
  if (!v.urls) {
    const [t1, t2] = clicked(doc, c, c.picks.title);
    const card = t1 && t2 ? cardFromPicks(doc, t1, t2) : null;
    if (card) {
      r = { ...r, reader: { ...r.reader, card } };
      v = judge(doc, page, c, r);
    }
    if (!v.urls) {
      r = withField('url', pickField('url', c.picks.url));
      v = judge(doc, page, c, r);
    }
  }
  if (!v.names) r = withField('title', pickField('title', c.picks.title));
  if (v.prices === false) r = withField('price', pickField('price', c.picks.price));
  return r;
}

interface Row {
  store: string;
  cards: string;
  name: string;
  address: string;
  price: string;
  /** null: not measured (the adapter itself finds no cards on the page). */
  fully: boolean | null;
  afterPicks: boolean | null;
}

const mark = (ok: boolean | null): string => (ok === null ? '–' : ok ? '✓' : '✗');

function measure(c: Case, load: (p: Page) => Document): Row {
  const cardsDoc = load(c.cards);
  const first = firstProposal(cardsDoc, c.cards, c);
  const v = judge(cardsDoc, c.cards, c, first);
  const fixed = judge(cardsDoc, c.cards, c, afterPicks(cardsDoc, c.cards, c, first));

  let prices = v.prices;
  let fixedPrices = fixed.prices;
  if (c.price) {
    const priceDoc = load(c.price);
    const p = firstProposal(priceDoc, c.price, c);
    prices = judge(priceDoc, c.price, c, p).prices;
    fixedPrices = judge(priceDoc, c.price, c, afterPicks(priceDoc, c.price, c, p)).prices;
  }
  const fully = v.urls && v.names && prices === true;
  return {
    store: c.name,
    cards: `${v.read}/${v.expected}`,
    name: mark(v.names),
    address: mark(v.urls),
    price: mark(prices),
    fully,
    afterPicks: fully || (fixed.urls && fixed.names && fixedPrices === true),
  };
}

function printTable(rows: Row[]): void {
  console.table(
    rows.map((r) => ({
      hurtownia: r.store,
      karty: r.cards,
      nazwa: r.name,
      adres: r.address,
      kwota: r.price,
      'pierwsza propozycja': mark(r.fully),
      'po wskazaniu': mark(r.afterPicks),
    })),
  );
}

describe('guesser measurement on the six saved stores (the wizard gate)', () => {
  it('gets at least 4 of 6 stores fully right at first, and all 6 after the user points at what failed', () => {
    const rows = CASES.map((c) => measure(c, (p) => loadFixture(p.file, p.url)));
    printTable(rows);
    const fullyCorrect = rows.filter((r) => r.fully === true).length;
    const correctAfterPicks = rows.filter((r) => r.afterPicks === true).length;
    expect(fullyCorrect).toBeGreaterThanOrEqual(4);
    expect(correctAfterPicks).toBe(6);
  }, 120_000);
});

// ---------------------------------------------------------------------------------------------------------
// One-off: the same measurement on the user's full saved pages (wholesale prices and account data: never copied
// into the repository, never printed beyond ✓/✗ and counts). Set WC_DIAG_DIR to the diagnostics folder to run.

const DIAG_DIR = process.env.WC_DIAG_DIR;

/** The query the page was searched with: the search box's value, else a query parameter of its canonical address. */
function queryOf(doc: Document): string | null {
  for (const input of Array.from(doc.querySelectorAll('input'))) {
    const type = (input.getAttribute('type') ?? 'text').toLowerCase();
    const name = `${input.getAttribute('name') ?? ''} ${input.getAttribute('placeholder') ?? ''} ${input.className}`;
    const value = clean(input.getAttribute('value') ?? (input as HTMLInputElement).value);
    if ((type === 'search' || type === 'text') && /search|szukaj|phrase|^s\b|\bq\b/i.test(name) && value) return value;
  }
  const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href');
  if (canonical) {
    try {
      const params = new URL(canonical).searchParams;
      for (const k of ['s', 'q', 'phrase', 'search', 'search_phrase']) {
        const v = params.get(k);
        if (v) return v;
      }
    } catch {
      /* not an address */
    }
  }
  return null;
}

/** The page's own address when it says so (canonical / og:url on the store's site), else the store's home page. */
function addressOf(doc: Document, a: StoreAdapter): string {
  const said = doc.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? doc.querySelector('meta[property="og:url"]')?.getAttribute('content');
  try {
    if (said && new URL(said).hostname.replace(/^www\./, '') === new URL(a.homeUrl).hostname.replace(/^www\./, '')) return said;
  } catch {
    /* not an address */
  }
  return a.homeUrl;
}

describe.skipIf(!DIAG_DIR || !existsSync(DIAG_DIR))('guesser measurement on full saved pages (WC_DIAG_DIR)', () => {
  it('reports ✓/✗ per saved page', () => {
    const files = readdirSync(DIAG_DIR!).filter((f) => f.endsWith('.html')).sort();
    const rows: Row[] = [];
    for (const file of files) {
      const c0 = CASES.find((c) => file.startsWith(`${c.name}-`));
      if (!c0) continue;
      const path = join(DIAG_DIR!, file);
      const html = readFileSync(path, 'utf8');
      // A silent console: the saved pages hold prices and account data, and only ✓/✗ and counts may be printed.
      const probe = new JSDOM(html, { url: c0.adapter.homeUrl, virtualConsole: new VirtualConsole() }).window.document;
      const url = addressOf(probe, c0.adapter);
      const query = queryOf(probe) ?? c0.query;
      const doc = new JSDOM(html, { url, virtualConsole: new VirtualConsole() }).window.document;
      const count = c0.adapter.extract(doc, url).length;
      const store = `${c0.name} #${rows.filter((r) => r.store.startsWith(c0.name)).length + 1}`;
      if (count === 0) {
        // No cards for the adapter either (a no-results page): nothing to measure.
        rows.push({ store, cards: '0/0', name: '–', address: '–', price: '–', fully: null, afterPicks: null });
        continue;
      }
      const page: Page = { file: path, url, minCards: Math.max(1, Math.min(3, count)) };
      const c: Case = { ...c0, query, cards: page, price: undefined };
      rows.push({ ...measure(c, () => doc), store });
    }
    printTable(rows);
    expect(rows.length).toBeGreaterThan(0);
  }, 600_000);
});
