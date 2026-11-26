import { describe, expect, it } from 'vitest';
import { mobilesentrix } from '../../src/adapters/mobilesentrix';
import { adapterContract, loadFixture } from './contract';

const RESULTS = 'tests/fixtures/mobilesentrix/lcd-iphone-13.html';
const EMPTY = 'tests/fixtures/mobilesentrix/empty.html';

describe('mobilesentrix adapter', () => {
  adapterContract(mobilesentrix, { results: RESULTS, empty: EMPTY });

  const doc = loadFixture(RESULTS, mobilesentrix.homeUrl);
  const products = mobilesentrix.extract(doc, mobilesentrix.homeUrl);

  it('reads the first product exactly', () => {
    const first = products[0]!;
    expect({
      title: first.title,
      amount: first.price.amount,
      currency: first.price.currency,
      url: first.url,
    }).toEqual({
      title: 'LCD Assembly For iPhone 13 (Aftermarket: AQ7 / Incell)',
      amount: 14.94,
      currency: 'EUR',
      url: 'https://www.mobilesentrix.eu/lcd-assembly-for-iphone-13-aftermarket-aq7-incell',
    });
  });

  it('extracts every card of the main list', () => {
    expect(products).toHaveLength(37);
  });

  it('shows prices to guests, excluding VAT', () => {
    expect(products.filter((p) => p.price.amount !== null).length / products.length).toBeGreaterThan(0.8);
    expect(products.every((p) => p.price.vatMode === 'netto')).toBe(true);
  });

  it('takes the current price, not the "Without Core" one', () => {
    const oem = products.find((p) => p.title === 'OLED Assembly For iPhone 13 (Genuine OEM)')!;
    expect(oem.price.amount).toBe(218.77);
  });

  it('derives stock from the card controls', () => {
    expect(products[0]!.inStock).toBe(true);
    const notify = products.filter((p) => p.inStock === false);
    expect(notify).toHaveLength(2);
    expect(notify[0]!.availabilityText).toBe('Notify Me');
  });

  it('does not see a guest as logged in', () => {
    expect(doc.querySelector(mobilesentrix.selectors.loggedIn)).toBeNull();
    expect(loadFixture(EMPTY, mobilesentrix.homeUrl).querySelector(mobilesentrix.selectors.loggedIn)).toBeNull();
  });
});
