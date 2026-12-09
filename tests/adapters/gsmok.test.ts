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
    expect(doc.querySelector(gsmok.selectors.empty!)).toBeNull();
  });
});

// Since December 2026 the search page draws its cards client-side (Typesense / InstantSearch):
// they sit in div.ais-Hits > ol inside #products-list, the title is h3.product-title and the
// picture is a <picture> whose <img> holds only the placeholder.
describe('gsmok adapter, client-side results list (logged in)', () => {
  const LOGGED_IN = 'tests/fixtures/gsmok/s21-bateria-logged-in.html';
  const EMPTY_LOGGED_IN = 'tests/fixtures/gsmok/empty-logged-in.html';
  adapterContract(gsmok, { results: LOGGED_IN, empty: EMPTY_LOGGED_IN });

  const doc = loadFixture(LOGGED_IN, PAGE_URL);
  const products = gsmok.extract(doc, PAGE_URL);

  it('reads the first product exactly', () => {
    expect(products[0]).toMatchObject({
      title: 'BATERIA DO SAMSUNG G990 GALAXY S21 FE EB-BG990ABY 4370MAH',
      url: 'https://gsmok.pl/bateria-do-samsung-g990-galaxy-s21-fe-eb-bg990aby-4370mah-a106573',
      sku: '106573',
      inStock: true,
      imageUrl:
        'https://gsmok.pl/pliki_opis/norm_bateria-do-samsung-g990-galaxy-s21-fe-eb-bg990aby-4370mah-a106573-4769-1.webp',
    });
    expect(products[0]?.price).toMatchObject({ amount: 11.11, currency: 'PLN', vatMode: 'netto' });
  });

  it('extracts every card', () => {
    expect(products).toHaveLength(6);
  });

  it('reads an unavailable card', () => {
    expect(products[5]).toMatchObject({ inStock: false, availabilityText: 'Produkt niedostępny' });
  });

  it('sees the session as logged in', () => {
    expect(doc.querySelector(gsmok.selectors.loggedIn)).not.toBeNull();
  });

  it('does not see the no-results message on a results page', () => {
    expect(doc.querySelector(gsmok.selectors.empty!)).toBeNull();
  });

  // The item template returns an <li>, which InstantSearch puts inside its own li.ais-Hits-item.
  // The live page keeps that nesting; only a saved and re-read copy flattens the cards into siblings.
  it('recognizes the live page, where each card sits inside li.ais-Hits-item', () => {
    const live = loadFixture(LOGGED_IN, PAGE_URL);
    for (const card of [...live.querySelectorAll('li.product-block')]) {
      const item = live.createElement('li');
      item.className = 'ais-Hits-item';
      card.replaceWith(item);
      item.append(card);
    }
    expect(live.querySelector('.ais-Hits-item > li.product-block')).not.toBeNull();
    expect(live.querySelector(gsmok.selectors.results)).not.toBeNull();
    expect(gsmok.extract(live, PAGE_URL)).toHaveLength(6);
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
