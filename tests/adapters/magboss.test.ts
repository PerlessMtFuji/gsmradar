import { describe, expect, it } from 'vitest';
import { magboss } from '../../src/adapters/magboss';
import { adapterContract, loadFixture } from './contract';

const RESULTS = 'tests/fixtures/magboss/lcd-iphone-13.html';
const EMPTY = 'tests/fixtures/magboss/empty.html';
const PAGE_URL = 'https://magboss.pl/search?phrase=lcd%20iphone%2013&inDesc=true';

describe('magboss adapter', () => {
  adapterContract(magboss, { results: RESULTS, empty: EMPTY });

  const doc = loadFixture(RESULTS, PAGE_URL);
  const products = magboss.extract(doc, PAGE_URL);

  it('reads the first product exactly', () => {
    const first = products[0];
    expect({
      title: first?.title,
      amount: first?.price.amount,
      currency: first?.price.currency,
      vatMode: first?.price.vatMode,
      url: first?.url,
    }).toEqual({
      title: 'Taśma montażowa LCD iPhone 13 mini',
      // The card shows "7,53 zł" (unlabelled, brutto) and "6,12 zł netto"; we read the netto one.
      amount: 6.12,
      currency: 'PLN',
      vatMode: 'netto',
      url: 'https://magboss.pl/product/61594,tasma-montazowa-lcd-iphone-13-mini',
    });
    expect(first?.price.text).toBe('6,12 zł netto');
    expect(first?.sku).toBe('61594');
    expect(magboss.defaultVatMode).toBe('netto');
  });

  it('extracts as many cards as the page announces, once each', () => {
    // The heading reads: Wyniki wyszukiwania - "lcd iphone 13" (29)
    const announced = Number(/\d+/.exec(doc.querySelector('h1 + span')?.textContent ?? '')?.[0]);
    expect(announced).toBe(29);
    expect(products).toHaveLength(announced);
    expect(new Set(products.map((p) => p.url)).size).toBe(announced);
  });

  it('shows prices to guests', () => {
    expect(products.filter((p) => p.price.amount !== null).length / products.length).toBeGreaterThan(0.8);
  });

  it('reads availability from the card', () => {
    expect(products[0]).toMatchObject({ inStock: true, availabilityText: 'Ilość ograniczona' });
    expect(products[1]).toMatchObject({ inStock: true, availabilityText: 'Dużo na stanie' });
    // The 25th card also carries a "Cena do negocjacji" badge, which is not a stock label.
    expect(products[24]).toMatchObject({ inStock: true, availabilityText: 'Ostatnie sztuki', sku: '36384' });
    // The last two cards have no stock bar and no cart button, only a badge.
    expect(products[27]).toMatchObject({ inStock: false, availabilityText: 'Czasowo niedostępny' });
    expect(products.filter((p) => p.inStock === false)).toHaveLength(2);
    expect(products.filter((p) => p.inStock === null)).toHaveLength(0);
  });

  it('does not see a guest as logged in', () => {
    expect(doc.querySelector(magboss.selectors.loggedIn)).toBeNull();
    expect(loadFixture(EMPTY, PAGE_URL).querySelector(magboss.selectors.loggedIn)).toBeNull();
  });

  it('does not see the no-results message on a results page', () => {
    expect(doc.querySelector(magboss.selectors.empty!)).toBeNull();
  });

  it('points at the login page the shop links to', () => {
    expect(doc.querySelector('a[href="/user/login"]')).not.toBeNull();
    expect(magboss.loginUrl).toBe('https://magboss.pl/user/login');
  });
});

// Two real cards and the account links from a logged-in page; prices made up.
describe('magboss adapter, logged in', () => {
  const PAGE_URL = 'https://magboss.pl/search?phrase=lcd&inDesc=true';
  const doc = loadFixture('tests/fixtures/magboss/logged-in-results.html', PAGE_URL);

  it('is recognized as logged in', () => {
    expect(doc.querySelector(magboss.selectors.loggedIn)).not.toBeNull();
  });
  it('still sees a guest as a guest', () => {
    // Guests also get a "Moje konto" link to /account; only its sub-pages mean an account.
    for (const page of ['tests/fixtures/magboss/lcd-iphone-13.html', 'tests/fixtures/magboss/empty.html']) {
      expect(loadFixture(page, PAGE_URL).querySelector(magboss.selectors.loggedIn)).toBeNull();
    }
  });
  it('reads the netto price of every card', () => {
    expect(magboss.extract(doc, PAGE_URL).map((p) => [p.price.amount, p.price.vatMode, p.sku])).toEqual([
      [12.34, 'netto', '62060'],
      [56.78, 'netto', '71903'],
    ]);
  });
});

describe('magboss thumbnails', () => {
  const products = magboss.extract(loadFixture(RESULTS, magboss.homeUrl), magboss.homeUrl);
  it('reads a 128w variant from the srcset, not the 3840w src', () => {
    const url = products[0]!.imageUrl!;
    expect(url.startsWith('https://magboss.pl/_next/image?url=')).toBe(true);
    expect(url.endsWith('&w=128&q=75')).toBe(true);
  });
});
