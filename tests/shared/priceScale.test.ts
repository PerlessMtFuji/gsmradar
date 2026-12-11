import { describe, expect, it } from 'vitest';
import type { ResultGroup, ResultSection, Row } from '../../src/shared/arrange';
import { priceScale, scaleMarks, type PriceMark } from '../../src/shared/priceScale';
import type { Quality } from '../../src/shared/types';

function row(amount: number | null, inStock: boolean | null, quality: Quality = 'oryginal', storeId = 's'): Row {
  return {
    storeId,
    title: 'LCD',
    price: { amount, currency: 'PLN', vatMode: 'netto', text: `${amount}` },
    availabilityText: '',
    inStock,
    url: 'https://example.test/p',
    displayAmount: amount,
    converted: false,
    quality,
    colors: [],
  };
}

const group = (key: string, rows: Row[]): ResultGroup => ({ key, label: key, rows });
const section = (quality: Quality, groups: ResultGroup[]): ResultSection => ({
  quality,
  count: groups.reduce((n, g) => n + g.rows.length, 0),
  from: null,
  groups,
});
const mark = (amount: number): PriceMark => ({ amount, quality: 'oryginal', storeId: 's' });

describe('priceScale', () => {
  it('rounds the range outward to a round step', () => {
    const s = priceScale([mark(119), mark(541.5)]);
    expect(s?.min).toBe(100);
    expect(s?.max).toBe(600);
    expect(s?.ticks).toEqual([100, 200, 300, 400, 500, 600]);
  });

  it('keeps at most eight ticks for an outlier', () => {
    const s = priceScale([mark(30), mark(2400)]);
    expect(s).not.toBeNull();
    expect(s!.ticks.length).toBeLessThanOrEqual(8);
    expect(s!.min).toBeLessThanOrEqual(30);
    expect(s!.max).toBeGreaterThanOrEqual(2400);
  });

  it('widens a range of identical prices', () => {
    const s = priceScale([mark(100), mark(100)]);
    expect(s?.min).toBe(100);
    expect(s!.max).toBeGreaterThan(100);
  });

  it('returns null for fewer than two marks', () => {
    expect(priceScale([])).toBeNull();
    expect(priceScale([mark(100)])).toBeNull();
  });

  it('keeps the marks it was given', () => {
    const marks = [mark(10), mark(20)];
    expect(priceScale(marks)?.marks).toEqual(marks);
  });
});

describe('scaleMarks', () => {
  it('leaves out foreign currency, unknown VAT, unread prices and out-of-stock offers', () => {
    const marks = scaleMarks([
      section('oryginal', [
        group('pln', [row(100, true, 'oryginal', 'a'), row(110, null, 'oryginal', 'b'), row(90, false), row(null, true)]),
        group('cur:EUR', [row(20, true)]),
        group('vat-unknown', [row(80, true)]),
        group('no-price', [row(null, true)]),
      ]),
    ]);
    expect(marks).toEqual([
      { amount: 100, quality: 'oryginal', storeId: 'a' },
      { amount: 110, quality: 'oryginal', storeId: 'b' },
    ]);
  });

  it('includes rows whatever section they are in', () => {
    const marks = scaleMarks([
      section('oryginal', [group('pln', [row(100, true, 'oryginal')])]),
      section('zamiennik', [group('pln', [row(40, true, 'zamiennik')])]),
    ]);
    expect(marks.map((m) => [m.amount, m.quality])).toEqual([
      [100, 'oryginal'],
      [40, 'zamiennik'],
    ]);
  });
});
