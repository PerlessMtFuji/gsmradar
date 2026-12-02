import { describe, expect, it } from 'vitest';
import { mobilesentrix, qualityFromBadge } from '../../src/adapters/mobilesentrix';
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

describe('mobilesentrix thumbnails and quality', () => {
  const products = mobilesentrix.extract(loadFixture(RESULTS, mobilesentrix.homeUrl), mobilesentrix.homeUrl);
  it('reads the product picture, not the badge', () => {
    expect(products[0]!.imageUrl).toBe(
      'https://static.mobilesentrix.eu/catalog/product/small_image/1/7/1781711608-6a32c2f87bfdc.webp',
    );
  });
  it('reads the explicit quality badge', () => {
    expect(products[0]!.qualityHint).toBe('zamiennik');
    const count = (q: string | undefined) => products.filter((p) => p.qualityHint === q).length;
    expect(count('oryginal')).toBe(8);
    expect(count('uzywany')).toBe(4);
    expect(count('zamiennik')).toBe(10);
    expect(count(undefined)).toBe(15);
  });
});

describe('qualityFromBadge', () => {
  it('reads a refurbished badge as used even when it also says genuine', () => {
    expect(qualityFromBadge('Quality - Genuine Refurbished')).toBe('uzywany');
    expect(qualityFromBadge('Quality - Pulled')).toBe('uzywany');
    expect(qualityFromBadge('Quality - Used')).toBe('uzywany');
  });
  it('maps the other badges', () => {
    expect(qualityFromBadge('Quality - Genuine')).toBe('oryginal');
    expect(qualityFromBadge('Quality - Service Pack')).toBe('oryginal');
    expect(qualityFromBadge('Quality - Aftermarket')).toBe('zamiennik');
    expect(qualityFromBadge('Quality - Whatever')).toBeUndefined();
  });
});
