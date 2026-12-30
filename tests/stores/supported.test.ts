import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { adapterFromRecipe, readCards } from '../../src/core/recipeAdapter';
import { sanitizeSupported } from '../../src/core/recipeStore';
import { stockLevel } from '../../src/shared/stock';
import { supportedRaw } from '../../src/stores/supported';

const recipeDir = join(__dirname, '../../src/stores/supported');
const fixtureDir = join(__dirname, '../fixtures/supported');
const files = readdirSync(recipeDir).filter((f) => f.endsWith('.json'));

const probe = new JSDOM('').window.document;
const isSelector = (s: string): boolean => {
  try {
    probe.querySelector(s);
    return true;
  } catch {
    return false;
  }
};

const recipes = sanitizeSupported(supportedRaw, isSelector);
const page = (host: string, name: string): Document => new JSDOM(readFileSync(join(fixtureDir, host, name), 'utf8')).window.document;

describe('supported stores', () => {
  it('passes every bundled file through validation, silently skipping none', () => {
    expect(supportedRaw).toHaveLength(files.length);
    expect(recipes).toHaveLength(files.length);
  });

  for (const file of files) {
    const host = file.replace(/\.json$/, '');
    const raw: unknown = JSON.parse(readFileSync(join(recipeDir, file), 'utf8'));
    const recipe = sanitizeSupported([raw], isSelector)[0];

    describe(host, () => {
      it('is a valid supported recipe', () => {
        expect(sanitizeSupported([raw], isSelector)).toHaveLength(1);
      });

      it('loses nothing in validation: an optional block it drops (shipping, queryLang...) is an error here', () => {
        expect(recipe).toEqual(raw);
      });

      it('keeps its addresses exactly as they are in the file', () => {
        const file = raw as { homeUrl: string; loginUrl: string; search: { kind: string; template: string } };
        expect(recipe).toMatchObject({ homeUrl: file.homeUrl, loginUrl: file.loginUrl, search: { kind: 'url', template: file.search.template } });
        expect(adapterFromRecipe(recipe!).startSearch('lcd 13')).toEqual({ kind: 'url', url: file.search.template.replace('{query}', 'lcd%2013') });
      });

      it('is named after the host of its home address', () => {
        expect(new URL((raw as { homeUrl: string }).homeUrl).hostname.replace(/^www\./, '')).toBe(host);
      });

      it('has fixtures: results page, empty page and expected products', () => {
        for (const name of ['results.html', 'empty.html', 'expected.json']) expect(existsSync(join(fixtureDir, host, name))).toBe(true);
      });

      it('reads exactly the expected products from the results page', () => {
        const expected = JSON.parse(readFileSync(join(fixtureDir, host, 'expected.json'), 'utf8')) as {
          products: { title: string; amount: number | null; inStock: boolean | null }[];
        };
        const run = readCards(page(host, 'results.html'), recipe!.homeUrl, recipe!);
        expect(run.products.map((p) => ({ title: p.title, amount: p.price.amount, inStock: p.inStock }))).toEqual(expected.products);
      });

      it('has an empty marker that is on the empty page and not on the results page', () => {
        if (!recipe || !('selector' in recipe.empty)) return;
        expect(page(host, 'empty.html').querySelector(recipe.empty.selector)).not.toBeNull();
        expect(page(host, 'results.html').querySelector(recipe.empty.selector)).toBeNull();
      });
    });
  }
});

describe('serwistelefonow.com.pl, search with a single hit', () => {
  // The shop opens the product's own page instead of a list of one; the page also recommends other products.
  const recipe = recipes.find((r) => r.name === 'serwistelefonow.com.pl')!;
  const url = 'https://serwistelefonow.com.pl/produkt/wyswietlacz-realme-c75-5g-rmx3943/';
  it('reads that one product, and none of the recommended ones', () => {
    const doc = page('serwistelefonow.com.pl', 'product-page.html');
    expect(doc.querySelectorAll(recipe.card).length).toBeGreaterThan(0);
    expect(readCards(doc, url, recipe).products).toMatchObject([
      { title: 'Wyświetlacz Realme C75 5G – RMX3943', url, inStock: true, price: { amount: 150, vatMode: 'netto' } },
    ]);
  });
  it('waits for either kind of page', () => {
    const { results } = adapterFromRecipe(recipe, { userAdded: false }).selectors;
    for (const name of ['results.html', 'product-page.html']) expect(page('serwistelefonow.com.pl', name).querySelector(results)).not.toBeNull();
    expect(page('serwistelefonow.com.pl', 'empty.html').querySelector(results)).toBeNull();
  });
});

describe('parts-store.pl, search with a single hit', () => {
  // The shop opens the product's own page; the parts of that page fit the list's card, but hold neither a name nor a link.
  const recipe = recipes.find((r) => r.name === 'parts-store.pl')!;
  const url = 'https://parts-store.pl/product-pol-4787-Bateria.html?text=moto+e13';
  it('reads that one product, sold out', () => {
    const doc = page('parts-store.pl', 'product-page.html');
    expect(doc.querySelectorAll(recipe.card).length).toBeGreaterThan(0);
    const { products } = readCards(doc, url, recipe);
    expect(products).toMatchObject([
      { title: 'Bateria akumulator do Motorola Moto E13 E22s E32 G13 G22 G53 5000 mAh', url, inStock: false, price: { amount: 54.9, vatMode: 'brutto' } },
    ]);
    expect(products[0]?.imageUrl).toMatch(/^https:\/\/parts-store\.pl\/hpeciai\/.+4787_1\.\w+$/);
  });
  it('takes a product without the "tell me when it is back" button for one in stock', () => {
    expect(readCards(page('parts-store.pl', 'product-page-in-stock.html'), url, recipe).products).toMatchObject([
      { title: 'Bateria do routera Huawei E5573 E5573S E5577 1500mAh', inStock: true, price: { amount: 26.9 } },
    ]);
  });
  it('does not take a list for a product page', () => {
    for (const name of ['results.html', 'empty.html']) expect(page('parts-store.pl', name).querySelector(recipe.productPage?.card ?? '*')).toBeNull();
  });
});

describe('levels of availability', () => {
  const levels = (host: string) => {
    const recipe = recipes.find((r) => r.name === host)!;
    return readCards(page(host, 'results.html'), recipe.homeUrl, recipe).products.map((p) => {
      const { level, count } = stockLevel(p.inStock, p.availabilityText);
      return [level, count];
    });
  };
  it('telesalon.pl: the number of pieces, 1–2 of which the shop calls a very small quantity, or the badge', () => {
    expect(levels('telesalon.pl')).toEqual([
      ['available', 20], ['last', 2], ['last', 1], ['available', 4], ['out', null], ['out', null],
    ]);
  });
  it('gsm-club.pl: waiting for a delivery is out of stock, no badge is in stock', () => {
    expect(levels('gsm-club.pl')).toEqual([['available', null], ['available', null], ['out', null]]);
  });
});
