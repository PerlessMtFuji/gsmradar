import { describe, expect, it } from 'vitest';
import { gsmok } from '../../src/adapters/gsmok';
import { adapterContract, loadFixture } from './contract';

const RESULTS = 'tests/fixtures/gsmok/lcd-iphone-13.html';
const EMPTY = 'tests/fixtures/gsmok/empty.html';
const PAGE_URL = 'https://gsmok.pl/search';

describe('gsmok adapter', () => {
  adapterContract(gsmok, { results: RESULTS, empty: EMPTY });

  const doc = loadFixture(RESULTS, PAGE_URL);
  const products = gsmok.extract(doc, PAGE_URL);

  it('reads the first product exactly', () => {
    const first = products[0];
    expect({
      title: first?.title,
      amount: first?.price.amount,
      currency: first?.price.currency,
      url: first?.url,
    }).toEqual({
      title: 'PŁYTKA CLONE-DZ03 DO PROGRAMOWANIA TRUE TONE IPHONE 13 PRO / 13 PRO MAX / 14 PRO / 14 PRO MAX QIANLI',
      amount: 73.57,
      currency: 'PLN',
      url: 'https://gsmok.pl/plytka-clone-dz03-do-programowania-true-tone-iphone-13-pro-13-pro-max-14-pro-14-pro-max-qianli-a119939',
    });
    expect(first?.price.vatMode).toBe('netto');
    expect(first?.sku).toBe('119939');
  });

  it('extracts every card of the main list, once', () => {
    expect(products).toHaveLength(100);
    expect(new Set(products.map((p) => p.url)).size).toBe(100);
  });

  it('shows prices to guests', () => {
    expect(products.filter((p) => p.price.amount !== null).length / products.length).toBeGreaterThan(0.8);
  });

  it('reads availability from the card', () => {
    expect(products[0]).toMatchObject({ inStock: true, availabilityText: '' });
    // 61st card in the fixture is marked "Produkt niedostępny".
    expect(products[60]).toMatchObject({ inStock: false, availabilityText: 'Produkt niedostępny' });
    expect(products.filter((p) => p.inStock === false)).toHaveLength(40);
  });

  it('does not see a guest as logged in', () => {
    expect(doc.querySelector(gsmok.selectors.loggedIn)).toBeNull();
    expect(loadFixture(EMPTY, PAGE_URL).querySelector(gsmok.selectors.loggedIn)).toBeNull();
  });

  it('does not see the no-results message on a results page', () => {
    expect(doc.querySelector(gsmok.selectors.empty)).toBeNull();
  });
});

describe('gsmok thumbnails', () => {
  const products = gsmok.extract(loadFixture(RESULTS, gsmok.homeUrl), gsmok.homeUrl);
  it('reads the product picture', () => {
    expect(products[0]!.imageUrl?.startsWith('https://gsmok.pl/pliki_opis/duze_plytka-clone-dz03')).toBe(true);
  });
  it('gives no picture for the "brak-zdjecia" placeholder', () => {
    const p = products.find((x) => x.title === 'WYŚWIETLACZ LCD DO APPLE IPHONE 13 661-21988 ORYGINAŁ SERVICE PACK')!;
    expect(p).toBeDefined();
    expect(p.imageUrl).toBeUndefined();
  });
});
