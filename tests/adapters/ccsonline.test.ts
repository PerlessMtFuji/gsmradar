import { describe, expect, it } from 'vitest';
import { ccsonline } from '../../src/adapters/ccsonline';
import { loadFixture } from './contract';

// What the shop shows a guest for a phrase it has nothing for ("lcd iphone 13").
const guestSearch = () => loadFixture('tests/fixtures/ccsonline/guest-search.html', ccsonline.homeUrl);

describe('ccsonline adapter, as a guest', () => {
  it('needs an account', () => {
    expect(ccsonline.requiresLogin).toBe(true);
  });
  it('sees the shop\'s "no results" message', () => {
    expect(guestSearch().querySelector(ccsonline.selectors.empty!)).not.toBeNull();
  });
  it('is recognized as not logged in', () => {
    expect(guestSearch().querySelector(ccsonline.selectors.loggedIn)).toBeNull();
  });
  it('finds no products', () => {
    expect(guestSearch().querySelector(ccsonline.selectors.results)).toBeNull();
    expect(ccsonline.extract(guestSearch(), ccsonline.homeUrl)).toEqual([]);
  });
});

// Guests do see product cards for phrases the shop knows ("wyświetlacz iphone 13"), without prices.
// The cards are the shop's own layout, not stock PrestaShop.
describe('ccsonline adapter, product cards', () => {
  const PAGE_URL = 'https://ccsonline.biz.pl/szukaj?controller=search&s=wy%C5%9Bwietlacz%20iphone%2013';
  const doc = loadFixture('tests/fixtures/ccsonline/guest-results.html', PAGE_URL);
  const products = ccsonline.extract(doc, PAGE_URL);

  it('recognizes the results page', () => {
    expect(doc.querySelector(ccsonline.selectors.results)).not.toBeNull();
    expect(doc.querySelector(ccsonline.selectors.empty!)).toBeNull();
  });
  it('extracts every card', () => {
    expect(products).toHaveLength(13);
    expect(new Set(products.map((p) => p.url)).size).toBe(13);
  });
  it('reads the first product exactly', () => {
    const first = products[0];
    expect({ title: first?.title, url: first?.url, sku: first?.sku, amount: first?.price.amount }).toEqual({
      title: 'Apple iPhone 17 Pro Max 1TB /Cosmic Orange',
      url: 'https://ccsonline.biz.pl/urzadzenia/48404-apple-iphone-17-pro-max-1tb-cosmorange-195950640168.html',
      sku: 'AP-17M1T-PL1-OR_357778146337779',
      amount: null,
    });
  });
});

// Three real cards from a logged-in page (unavailable, available, last pieces); prices made up.
describe('ccsonline adapter, logged in', () => {
  const PAGE_URL = 'https://ccsonline.biz.pl/szukaj?controller=search&s=lcd';
  const doc = loadFixture('tests/fixtures/ccsonline/logged-in-results.html', PAGE_URL);
  const products = ccsonline.extract(doc, PAGE_URL);

  it('is recognized as logged in', () => {
    expect(doc.querySelector(ccsonline.selectors.loggedIn)).not.toBeNull();
  });
  it('reads prices as gross PLN', () => {
    expect(products.map((p) => [p.price.amount, p.price.currency, p.price.vatMode])).toEqual([
      [111.11, 'PLN', 'brutto'],
      [1234.56, 'PLN', 'brutto'],
      [99, 'PLN', 'brutto'],
    ]);
  });
  it('reads availability from the coloured label', () => {
    expect(products.map((p) => [p.availabilityText, p.inStock])).toEqual([
      ['Produkt niedostępny', false],
      ['Dostępny', true],
      ['Ostatnie sztuki w magazynie', true],
    ]);
  });
  it('takes the full title where the card shortens it with "..."', () => {
    expect(products[0]?.title).toBe('XT2401-1 MODUŁ LCD peach fuzz 5D68C24470 5D68C24485 MOTOROLA EDGE 50 ULTRA');
    expect(products[0]?.sku).toBe('X-5D68C24470');
  });
});

describe('ccsonline thumbnails', () => {
  const products = ccsonline.extract(
    loadFixture('tests/fixtures/ccsonline/logged-in-results.html', ccsonline.homeUrl),
    ccsonline.homeUrl,
  );
  it('reads the product picture', () => {
    expect(products[0]!.imageUrl).toBe(
      'https://ccsonline.biz.pl/134278-home_default/xt2401-1-modul-lcd-peach-fuzz-5d68c24470-5d68c24485-motorola-edge-50-ultra.jpg',
    );
  });
});
