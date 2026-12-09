import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { mobileparts } from '../../src/adapters/mobileparts';
import { adapterContract, loadFixture } from './contract';

const RESULTS = 'tests/fixtures/mobileparts/lcd-iphone-13.html';
const EMPTY = 'tests/fixtures/mobileparts/empty.html';
// Results render in an overlay; the address stays on the home page.
const PAGE_URL = 'https://www.mobileparts.shop/pl';

describe('mobileparts adapter', () => {
  adapterContract(mobileparts, { results: RESULTS, empty: EMPTY });

  const doc = loadFixture(RESULTS, PAGE_URL);
  const products = mobileparts.extract(doc, PAGE_URL);

  it('reads the first product exactly', () => {
    const first = products[0];
    expect({
      title: first?.title,
      amount: first?.price.amount,
      currency: first?.price.currency,
      url: first?.url,
    }).toEqual({
      title: "Display soft 'Genuine' on >iOS18 (Service Pack), For iPhone 13",
      amount: null,
      currency: 'EUR',
      url: new URL(
        "/pl/artykuł/części/661-21988-sp/display-soft-'genuine'-on-ios18-service-pack-for-iphone-13",
        PAGE_URL,
      ).href,
    });
    expect(first?.url.startsWith('https://www.mobileparts.shop/pl/artyku%C5%82/cz%C4%99%C5%9Bci/661-21988-sp/')).toBe(true);
    expect(first?.sku).toBe('661-21988-SP');
  });

  it('extracts every card of the first batch, once', () => {
    // The page lists "20 z 159"; the rest sits behind a "Pokaż więcej" button.
    expect(products).toHaveLength(20);
    expect(new Set(products.map((p) => p.url)).size).toBe(20);
    expect(new Set(products.map((p) => p.sku)).size).toBe(20);
  });

  it('finds no prices in the guest search list', () => {
    // Guest cards carry an empty price element (a lone &nbsp;), so the text is ''.
    for (const p of products) {
      expect(p.price).toEqual({ amount: null, currency: 'EUR', vatMode: 'nieznane', text: '' });
    }
  });

  it('reads a price when the card has one', () => {
    // Price markup copied from a home-page teaser tile of the same fixture, which uses the same component.
    const html = `<article class="view-list"><a class="number" href="/pl/x/1">AB-1</a>
      <a class="article-title" href="/pl/x/1">Some display</a>
      <div class="article-price"><span class="currency"><span>€</span><span class="amount">440,00</span></span></div></article>`;
    const [p] = mobileparts.extract(new JSDOM(html).window.document, PAGE_URL);
    expect(p?.price).toMatchObject({ amount: 440, currency: 'EUR', text: '€440,00' });
    expect(p).toMatchObject({ availabilityText: '', inStock: null });
  });

  it('reads availability from the card', () => {
    expect(products[0]).toMatchObject({ inStock: true, availabilityText: 'W magazynie' });
    expect(products[3]).toMatchObject({ inStock: false, availabilityText: 'Brak na stanie' });
    expect(products.filter((p) => p.inStock === true)).toHaveLength(19);
  });

  it('does not see a guest as logged in', () => {
    expect(doc.querySelector(mobileparts.selectors.loggedIn)).toBeNull();
    expect(loadFixture(EMPTY, PAGE_URL).querySelector(mobileparts.selectors.loggedIn)).toBeNull();
  });

  it('does not see the no-results message on a results page', () => {
    expect(doc.querySelector(mobileparts.selectors.empty!)).toBeNull();
  });
});

// Two real cards from a logged-in page; prices made up. Each card shows a brutto and a netto
// price (the second one also crossed-out old prices) and stock per warehouse.
describe('mobileparts adapter, logged in', () => {
  const doc = loadFixture('tests/fixtures/mobileparts/logged-in-results.html', PAGE_URL);
  const products = mobileparts.extract(doc, PAGE_URL);

  it('is recognized as logged in', () => {
    expect(doc.querySelector(mobileparts.selectors.loggedIn)).not.toBeNull();
    expect(loadFixture(RESULTS, PAGE_URL).querySelector(mobileparts.selectors.loggedIn)).toBeNull();
  });
  it('reads the current brutto price in PLN', () => {
    // Repairs are quoted brutto, so the shop's own brutto figure beats one computed from netto.
    expect(products.map((p) => [p.price.amount, p.price.currency, p.price.vatMode])).toEqual([
      [246, 'PLN', 'brutto'],
      [150, 'PLN', 'brutto'],
    ]);
  });
  it('reads stock per warehouse', () => {
    expect(products.map((p) => [p.availabilityText, p.inStock])).toEqual([
      ['PL: 3, NL: 10', true],
      ['PL: Brak w magazynie, NL: 5', true],
    ]);
  });
});

describe('mobileparts thumbnails', () => {
  it('reads the background picture of the media link (guest list)', () => {
    const products = mobileparts.extract(loadFixture(RESULTS, mobileparts.homeUrl), mobileparts.homeUrl);
    expect(
      products[0]!.imageUrl?.startsWith('https://images.mobileparts.shop/v7/Images/Part/1927/1926103/661-21988-SP.jpg'),
    ).toBe(true);
  });
  it('reads it on the logged-in page too', () => {
    const products = mobileparts.extract(
      loadFixture('tests/fixtures/mobileparts/logged-in-results.html', mobileparts.homeUrl),
      mobileparts.homeUrl,
    );
    expect(products[0]!.imageUrl?.startsWith('https://images.mobileparts.shop/v7/Images/Part/1298/1297340/')).toBe(true);
  });
});
