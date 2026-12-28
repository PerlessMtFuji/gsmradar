import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { ccsonline } from '../../src/adapters/ccsonline';
import { gsmok } from '../../src/adapters/gsmok';
import { marcell } from '../../src/adapters/marcell';
import { mobilesentrix } from '../../src/adapters/mobilesentrix';
import type { StoreAdapter } from '../../src/core/adapter';
import { adapterFromRecipe, type CardReader, EMPTY_UNSURE_AFTER_MS, readCards } from '../../src/core/recipeAdapter';
import type { StoreRecipe } from '../../src/shared/recipe';
import { loadFixture } from '../adapters/contract';

const base = (a: StoreAdapter): Pick<CardReader, 'id' | 'homeUrl' | 'currency' | 'vatMode'> => ({
  id: a.id,
  homeUrl: a.homeUrl,
  currency: a.defaultCurrency,
  vatMode: a.defaultVatMode,
});

const href = (selector: string) => ({ selector, attr: 'href' });
const text = (selector: string) => ({ selector });

// Hand-written recipes: selectors copied from the code adapters.
const marcellRecipe: CardReader = {
  ...base(marcell),
  card: '#js-product-list article.product-miniature',
  fields: {
    title: text('.product-title a'),
    url: href('.product-title a'),
    price: text('.product-price-and-shipping .price'),
    availability: text('#product-availability'),
    sku: text('.produktsymbol'),
    image: { selector: 'img', from: 'img' },
  },
};
const gsmokRecipe: CardReader = {
  ...base(gsmok),
  card: '#products-list li.product-block',
  fields: {
    title: text('h3.title, h3.product-title'),
    url: href('.product-block-left a[href]'),
    price: text('.prices .netto'),
    availability: { selector: '', attr: 'data-availability' },
    sku: { selector: '', attr: 'data-product' },
    image: { selector: 'img.p-2', from: 'img' },
  },
};
const sentrixRecipe: CardReader = {
  ...base(mobilesentrix),
  card: '.category-products .products-grid > li.item',
  fields: {
    title: text('.product-name'),
    url: href('a.product-image[href]'),
    price: text('.regular-price .price-info-span'),
    availability: text('.notify_btn'),
    image: { selector: 'img.small-img', from: 'img' },
  },
};
const ccsRecipe: CardReader = {
  ...base(ccsonline),
  card: '#js-product-list article.product-miniature',
  fields: {
    title: text('.mini-name a'),
    url: href('.mini-name a[href]'),
    price: text('.mini-price'),
    availability: text('.avail-label'),
    sku: text('.mini-ref span'),
    image: { selector: '.product-thumbnail img', from: 'img' },
  },
};

const MARCELL_URL = marcell.homeUrl;
const GSMOK_URL = 'https://gsmok.pl/search';
const SENTRIX_URL = mobilesentrix.homeUrl;
const CCS_URL = 'https://ccsonline.biz.pl/szukaj?controller=search&s=lcd';

function compare(adapter: StoreAdapter, recipe: CardReader, path: string, pageUrl: string) {
  const doc = loadFixture(path, pageUrl);
  const viaCode = adapter.extract(doc, pageUrl);
  const run = readCards(doc, pageUrl, recipe);
  return { viaCode, ...run };
}

describe('readCards on saved pages, against the code adapters', () => {
  const cases: [string, StoreAdapter, CardReader, string, string][] = [
    ['Mar-Cell', marcell, marcellRecipe, 'tests/fixtures/marcell/lcd-iphone-13.html', MARCELL_URL],
    ['GSMOK', gsmok, gsmokRecipe, 'tests/fixtures/gsmok/lcd-iphone-13.html', GSMOK_URL],
    ['MobileSentrix', mobilesentrix, sentrixRecipe, 'tests/fixtures/mobilesentrix/lcd-iphone-13.html', SENTRIX_URL],
    ['CCS', ccsonline, ccsRecipe, 'tests/fixtures/ccsonline/logged-in-results.html', CCS_URL],
  ];

  describe.each(cases)('%s', (_name, adapter, recipe, path, pageUrl) => {
    const { viaCode, products, matched } = compare(adapter, recipe, path, pageUrl);

    it('finds the same products with the same prices', () => {
      expect(viaCode.length).toBeGreaterThan(0);
      expect(products.map((p) => p.url)).toEqual(viaCode.map((p) => p.url));
      expect(products.map((p) => p.price.amount)).toEqual(viaCode.map((p) => p.price.amount));
      expect(matched).toBeGreaterThanOrEqual(products.length);
    });

    it('stamps the recipe id', () => {
      expect(products.every((p) => p.storeId === recipe.id)).toBe(true);
    });
  });

  it.each([
    ['GSMOK', gsmok, gsmokRecipe, 'tests/fixtures/gsmok/lcd-iphone-13.html', GSMOK_URL],
    ['CCS', ccsonline, ccsRecipe, 'tests/fixtures/ccsonline/logged-in-results.html', CCS_URL],
  ] as const)('%s: availability equals the adapter', (_n, adapter, recipe, path, pageUrl) => {
    const { viaCode, products } = compare(adapter, recipe, path, pageUrl);
    expect(products.map((p) => p.inStock)).toEqual(viaCode.map((p) => p.inStock));
  });

  it.each([
    ['Mar-Cell', marcell, marcellRecipe, 'tests/fixtures/marcell/lcd-iphone-13.html', MARCELL_URL],
    ['MobileSentrix', mobilesentrix, sentrixRecipe, 'tests/fixtures/mobilesentrix/lcd-iphone-13.html', SENTRIX_URL],
  ] as const)('%s: availability is unknown or agrees with the adapter, never the opposite', (_n, adapter, recipe, path, pageUrl) => {
    const { viaCode, products } = compare(adapter, recipe, path, pageUrl);
    products.forEach((p, i) => {
      if (p.inStock !== null) expect(p.inStock).toBe(viaCode[i]!.inStock);
    });
  });

  it('CCS: the adapter title (alt text) starts with the recipe title minus its trailing dots', () => {
    const { viaCode, products } = compare(ccsonline, ccsRecipe, 'tests/fixtures/ccsonline/logged-in-results.html', CCS_URL);
    products.forEach((p, i) => expect(viaCode[i]!.title.startsWith(p.title.replace(/\.\.\.$/, ''))).toBe(true));
  });
});

describe('readCards edge cases', () => {
  const recipe: CardReader = {
    id: 'x',
    homeUrl: 'https://x.pl/',
    currency: 'PLN',
    vatMode: 'brutto',
    card: '.card',
    fields: { title: text('.t'), url: href('a'), price: text('.p') },
  };
  const run = (html: string, r: CardReader = recipe) => {
    const doc = new JSDOM(`<body>${html}</body>`, { url: 'https://x.pl/search' }).window.document;
    return readCards(doc, 'https://x.pl/search', r);
  };

  it('reads a page with a single card', () => {
    const { products, matched } = run('<div class="card"><a href="/a"><span class="t">Part</span></a><b class="p">10,00 zł</b></div>');
    expect(matched).toBe(1);
    expect(products).toHaveLength(1);
    expect(products[0]).toMatchObject({ storeId: 'x', title: 'Part', url: 'https://x.pl/a', inStock: null });
    expect(products[0]!.price.amount).toBe(10);
  });

  it('skips a matching element without a link but counts it', () => {
    const { products, matched } = run(
      '<div class="card"><span class="t">No link</span><b class="p">1,00 zł</b></div>' +
        '<div class="card"><a href="/a"><span class="t">Ok</span></a><b class="p">2,00 zł</b></div>',
    );
    expect(matched).toBe(2);
    expect(products.map((p) => p.title)).toEqual(['Ok']);
  });

  it('skips a card whose link leaves the store', () => {
    const { products, matched } = run(
      '<div class="card"><a href="https://other.com/a"><span class="t">Away</span></a><b class="p">1,00 zł</b></div>',
    );
    expect(matched).toBe(1);
    expect(products).toEqual([]);
  });

  it('gives no amount for two amounts, keeping the raw text', () => {
    const { products } = run('<div class="card"><a href="/a"><span class="t">Two</span></a><b class="p">10,00 zł 12,00 zł</b></div>');
    expect(products[0]!.price.amount).toBeNull();
    expect(products[0]!.price.text).toBe('10,00 zł 12,00 zł');
  });

  it('reads an attribute and the card itself', () => {
    const { products } = run(
      '<div class="card" data-stock="0" data-sku="S1"><a href="/a"><span class="t">Part</span></a><b class="p">5,00 zł</b></div>',
      {
        ...recipe,
        fields: { ...recipe.fields, availability: { selector: '', attr: 'data-stock' }, sku: { selector: '', attr: 'data-sku' } },
      },
    );
    expect(products[0]).toMatchObject({ inStock: false, sku: 'S1', availabilityText: '0' });
  });

  it('reads a badge only unavailable products carry: no badge means in stock', () => {
    const badge = { ...recipe, fields: { ...recipe.fields, availability: { selector: '.off', whenAbsent: 'in-stock' as const } } };
    const { products } = run(
      '<div class="card"><a href="/a"><span class="t">A</span></a><b class="p">5,00 zł</b></div>' +
        '<div class="card"><a href="/b"><span class="t">B</span></a><b class="p">5,00 zł</b><i class="off">Chwilowo niedostępny</i></div>' +
        '<div class="card"><a href="/c"><span class="t">C</span></a><b class="p">5,00 zł</b><i class="off">Nowość</i></div>',
      badge,
    );
    expect(products.map((p) => p.inStock)).toEqual([true, false, null]);
    expect(products.map((p) => p.availabilityText)).toEqual(['', 'Chwilowo niedostępny', 'Nowość']);
  });

  it('without the badge note a missing availability element stays unknown', () => {
    const { products } = run('<div class="card"><a href="/a"><span class="t">A</span></a><b class="p">5,00 zł</b></div>', {
      ...recipe,
      fields: { ...recipe.fields, availability: { selector: '.off' } },
    });
    expect(products[0]!.inStock).toBeNull();
  });

  it('reads a background picture and an img', () => {
    const html =
      '<div class="card"><a href="/a"><span class="t">Part</span></a><b class="p">5,00 zł</b>' +
      '<div class="pic" style="background-image: url(/bg.jpg)"></div><img src="/i.jpg"></div>';
    const bg = run(html, { ...recipe, fields: { ...recipe.fields, image: { selector: '.pic', from: 'background' } } });
    expect(bg.products[0]!.imageUrl).toBe('https://x.pl/bg.jpg');
    const img = run(html, { ...recipe, fields: { ...recipe.fields, image: { selector: 'img', from: 'img' } } });
    expect(img.products[0]!.imageUrl).toBe('https://x.pl/i.jpg');
  });
});

describe('adapterFromRecipe', () => {
  const recipe: StoreRecipe = {
    version: 1,
    id: 'x',
    name: 'X',
    homeUrl: 'https://x.pl/',
    loginUrl: 'https://x.pl/login',
    taughtAt: '2026-12-09T10:00:00Z',
    currency: 'PLN',
    vatMode: 'brutto',
    search: { kind: 'url', template: 'https://x.pl/s?q={query}' },
    card: '.card',
    fields: { title: { selector: '.t' }, url: { selector: 'a', attr: 'href' }, price: { selector: '.p' } },
    empty: { selector: '.none' },
    login: { mode: 'none' },
    priceRate: 0.9,
  };

  it('builds a url search with the query encoded', () => {
    const a = adapterFromRecipe(recipe);
    expect(a.startSearch('lcd a&b +ż')).toEqual({ kind: 'url', url: 'https://x.pl/s?q=lcd%20a%26b%20%2B%C5%BC' });
    expect(a.selectors.results).toBe('.card');
    expect(a.userAdded).toBe(true);
    expect(a.expectedPriceRate).toBe(0.9);
  });

  it('is not user-added when built for a supported store', () => {
    expect(adapterFromRecipe(recipe, { userAdded: false }).userAdded).toBe(false);
    expect(adapterFromRecipe(recipe, { userAdded: true }).userAdded).toBe(true);
  });

  it('carries shipping and queryLang over to the adapter, and adds neither when absent', () => {
    const shipping = {
      currency: 'PLN' as const,
      vat: 'netto' as const,
      methods: [{ label: 'Kurier', cost: 15 }],
      checkedAt: '2026-12-10',
      sourceUrl: 'https://x.pl/dostawa',
    };
    const a = adapterFromRecipe({ ...recipe, shipping, queryLang: 'both' });
    expect(a.shipping).toEqual(shipping);
    expect(a.queryLang).toBe('both');
    const plain = adapterFromRecipe(recipe);
    expect(plain).not.toHaveProperty('shipping');
    expect(plain).not.toHaveProperty('queryLang');
  });

  it('carries a pinned page language, and none when the recipe has none', () => {
    expect(adapterFromRecipe({ ...recipe, pageLang: 'en' }).pageLang).toBe('en');
    expect(adapterFromRecipe(recipe)).not.toHaveProperty('pageLang');
  });

  it('does not treat $ in the query as a replacement pattern', () => {
    expect(adapterFromRecipe(recipe).startSearch("a$&b")).toEqual({ kind: 'url', url: 'https://x.pl/s?q=a%24%26b' });
  });

  it('builds a form search', () => {
    const a = adapterFromRecipe({
      ...recipe,
      search: { kind: 'form', url: 'https://x.pl/', inputSelector: 'input[name=q]', submitSelector: 'button' },
    });
    expect(a.startSearch('lcd')).toEqual({
      kind: 'form', url: 'https://x.pl/', inputSelector: 'input[name=q]', submitSelector: 'button', query: 'lcd',
    });
    const noSubmit = adapterFromRecipe({ ...recipe, search: { kind: 'form', url: 'https://x.pl/', inputSelector: 'input' } });
    expect(noSubmit.startSearch('lcd')).toEqual({ kind: 'form', url: 'https://x.pl/', inputSelector: 'input', query: 'lcd' });
  });

  it('marks a store whose search has to be taught again, and never searches it', () => {
    const a = adapterFromRecipe({ ...recipe, search: { kind: 'relearn' } });
    expect(a.needsReteach).toBe(true);
    expect(a).toMatchObject({ id: 'x', name: 'X', loginUrl: 'https://x.pl/login' });
    expect(() => a.startSearch('lcd')).toThrow('naucz tę hurtownię od nowa');
    expect(adapterFromRecipe(recipe)).not.toHaveProperty('needsReteach');
  });

  it('maps login modes', () => {
    const none = adapterFromRecipe(recipe);
    expect(none.loginCheck).toBe('none');
    expect(none.selectors.loggedIn).toBe(':not(*)');
    expect(none.requiresLogin).toBe(false);

    const unknown = adapterFromRecipe({ ...recipe, login: { mode: 'unknown' } });
    expect(unknown.loginCheck).toBe('unknown');
    expect(unknown.selectors.loggedIn).toBe(':not(*)');

    const detected = adapterFromRecipe({ ...recipe, login: { mode: 'detected', selector: 'a.logout', requiresLogin: true } });
    expect(detected.loginCheck).toBeUndefined();
    expect(detected.selectors.loggedIn).toBe('a.logout');
    expect(detected.requiresLogin).toBe(true);
    expect(detected.loggedInWaitMs).toBe(2000);
  });

  it('maps the empty marker', () => {
    const known = adapterFromRecipe(recipe);
    expect(known.selectors.empty).toBe('.none');
    expect(known.emptyUnsureAfterMs).toBeUndefined();

    const unsure = adapterFromRecipe({ ...recipe, empty: { unsure: true } });
    expect(unsure.selectors.empty).toBeUndefined();
    expect(unsure.emptyUnsureAfterMs).toBe(EMPTY_UNSURE_AFTER_MS);
    expect(EMPTY_UNSURE_AFTER_MS).toBe(4000);
  });

  it('extracts through the recipe', () => {
    const doc = new JSDOM('<div class="card"><a href="/a"><span class="t">Part</span></a><b class="p">3,00 zł</b></div>', {
      url: 'https://x.pl/s',
    }).window.document;
    expect(adapterFromRecipe(recipe).extract(doc, 'https://x.pl/s').map((p) => p.title)).toEqual(['Part']);
  });
});
