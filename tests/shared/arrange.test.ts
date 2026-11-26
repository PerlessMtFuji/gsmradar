import { describe, expect, it } from 'vitest';
import lexicon from '../../resources/lexicon.default.json';
import { arrangeResults } from '../../src/shared/arrange';
import type { Currency, Product, VatMode } from '../../src/shared/types';

function p(title: string, amount: number | null, currency: Currency, vatMode: VatMode, inStock: boolean | null): Product {
  return {
    storeId: 's',
    title,
    price: { amount, currency, vatMode, text: amount === null ? 'Zaloguj się' : `${amount}` },
    availabilityText: '',
    inStock,
    url: 'https://example.test/p',
  };
}

const items = [
  p('LCD iPhone 13 A', 150, 'PLN', 'brutto', true),
  p('LCD iPhone 13 B', 129, 'PLN', 'netto', true),
  p('LCD iPhone 13 C', 100, 'PLN', 'netto', false),
  p('LCD iPhone 13 D', 41.5, 'EUR', 'netto', true),
  p('LCD iPhone 13 E', 90, 'PLN', 'nieznane', true),
  p('LCD iPhone 13 F', null, 'PLN', 'nieznane', null),
  p('LCD iPhone 13 Pro Max', 10, 'PLN', 'netto', true),
];
const base = { query: 'lcd iphone 13', lexicon, compareVat: 'netto' } as const;

describe('arrangeResults', () => {
  const r = arrangeResults(items, { ...base, onlyMatching: true, availableFirst: true });

  it('counts results hidden by the matcher', () => {
    expect(r.hiddenCount).toBe(1);
  });
  it('orders groups: PLN, other currencies, unknown VAT, no price', () => {
    expect(r.groups.map((g) => g.key)).toEqual(['pln', 'cur:EUR', 'vat-unknown', 'no-price']);
  });
  it('labels the groups', () => {
    expect(r.groups.map((g) => g.label)).toEqual([
      '',
      'Ceny w EUR',
      'Netto/brutto? — nie wiadomo',
      'Bez odczytanej ceny',
    ]);
  });
  it('puts available items first, then sorts by converted price', () => {
    expect(r.groups[0]?.rows.map((x) => x.title.slice(-1))).toEqual(['A', 'B', 'C']);
  });
  it('converts brutto to the compared mode and marks it', () => {
    expect(r.groups[0]?.rows[0]).toMatchObject({ displayAmount: 121.95, converted: true });
  });
  it('leaves prices already in the compared mode unmarked', () => {
    expect(r.groups[0]?.rows[1]).toMatchObject({ displayAmount: 129, converted: false });
  });
  it('does not convert foreign currency', () => {
    expect(r.groups[1]?.rows[0]).toMatchObject({ displayAmount: 41.5, converted: false });
  });
  it('sorts purely by price and hides nothing when both switches are off', () => {
    const r2 = arrangeResults(items, { ...base, onlyMatching: false, availableFirst: false });
    expect(r2.hiddenCount).toBe(0);
    expect(r2.groups[0]?.rows.map((x) => x.displayAmount)).toEqual([10, 100, 121.95, 129]);
  });
  it('orders availability true, unknown, false', () => {
    const r3 = arrangeResults(
      [p('X 1', 1, 'PLN', 'netto', false), p('X 2', 2, 'PLN', 'netto', null), p('X 3', 3, 'PLN', 'netto', true)],
      { query: 'x', lexicon, compareVat: 'netto', onlyMatching: false, availableFirst: true },
    );
    expect(r3.groups[0]?.rows.map((x) => x.displayAmount)).toEqual([3, 2, 1]);
  });
  it('returns nothing for no products', () => {
    expect(arrangeResults([], { ...base, onlyMatching: true, availableFirst: true })).toEqual({ groups: [], hiddenCount: 0 });
  });
});
