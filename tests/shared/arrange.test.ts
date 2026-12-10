import { describe, expect, it } from 'vitest';
import lexicon from '../../resources/lexicon.default.json';
import { arrangeResults, NO_FILTERS, type ArrangeOptions, type Filters } from '../../src/shared/arrange';
import type { Currency, Product, VatMode } from '../../src/shared/types';

function p(
  title: string,
  amount: number | null,
  currency: Currency,
  vatMode: VatMode,
  inStock: boolean | null,
  extra: Partial<Product> = {},
): Product {
  return {
    storeId: 's',
    title,
    price: { amount, currency, vatMode, text: amount === null ? 'Zaloguj się' : `${amount}` },
    availabilityText: '',
    inStock,
    url: 'https://example.test/p',
    ...extra,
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
const base: ArrangeOptions = {
  query: 'lcd iphone 13',
  lexicon,
  compareVat: 'netto',
  onlyMatching: true,
  sort: 'price-asc',
  availableFirst: true,
  storeNames: new Map(),
  filters: NO_FILTERS,
};
const withFilters = (f: Partial<Filters>): Filters => ({ ...NO_FILTERS, ...f });
const loose: ArrangeOptions = { ...base, onlyMatching: false, availableFirst: false };

describe('arrangeResults', () => {
  const r = arrangeResults(items, base);

  it('counts results hidden by the matcher', () => {
    expect(r.hidden.notMatching).toBe(1);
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
    const r2 = arrangeResults(items, loose);
    expect(r2.hidden).toEqual({ notMatching: 0, filtered: 0 });
    expect(r2.groups[0]?.rows.map((x) => x.displayAmount)).toEqual([10, 100, 121.95, 129]);
  });
  it('orders availability true, unknown, false', () => {
    const r3 = arrangeResults(
      [p('X 1', 1, 'PLN', 'netto', false), p('X 2', 2, 'PLN', 'netto', null), p('X 3', 3, 'PLN', 'netto', true)],
      { ...base, query: 'x', onlyMatching: false },
    );
    expect(r3.groups[0]?.rows.map((x) => x.displayAmount)).toEqual([3, 2, 1]);
  });
  it('returns nothing for no products', () => {
    const empty = arrangeResults([], base);
    expect(empty.groups).toEqual([]);
    expect(empty.hidden).toEqual({ notMatching: 0, filtered: 0 });
  });
});

describe('arrangeResults part words', () => {
  it('matches a Polish query against an English title with an empty user lexicon', () => {
    const r = arrangeResults([p('LCD iPhone 13 Incell', 100, 'PLN', 'netto', true)], {
      ...base,
      query: 'wyświetlacz iphone 13',
      lexicon: { synonyms: [], variants: [] },
    });
    expect(r.groups[0]?.rows).toHaveLength(1);
    expect(r.hidden.notMatching).toBe(0);
  });
});

describe('arrangeResults sorting', () => {
  it('sorts descending by price, keeping available first', () => {
    const r = arrangeResults(items, { ...base, sort: 'price-desc' });
    expect(r.groups[0]?.rows.map((x) => x.title.slice(-1))).toEqual(['B', 'A', 'C']);
    const r2 = arrangeResults(items, { ...loose, sort: 'price-desc' });
    expect(r2.groups[0]?.rows.map((x) => x.displayAmount)).toEqual([129, 121.95, 100, 10]);
  });
  it('sorts by store name, then by price ascending', () => {
    const r = arrangeResults(
      [
        p('X 1', 5, 'PLN', 'netto', true, { storeId: 'a' }),
        p('X 2', 9, 'PLN', 'netto', true, { storeId: 'b' }),
        p('X 3', 3, 'PLN', 'netto', true, { storeId: 'b' }),
        p('X 4', 1, 'PLN', 'netto', true, { storeId: 'a' }),
      ],
      { ...loose, query: 'x', sort: 'store', storeNames: new Map([['a', 'Zeta'], ['b', 'Alfa']]) },
    );
    expect(r.groups[0]?.rows.map((x) => x.title)).toEqual(['X 3', 'X 2', 'X 4', 'X 1']);
  });
  it('sorts by title with Polish collation', () => {
    const r = arrangeResults(
      [p('Ćma', 1, 'PLN', 'netto', true), p('Cytryna', 2, 'PLN', 'netto', true), p('Aaa', 3, 'PLN', 'netto', true)],
      { ...loose, query: 'x', sort: 'title' },
    );
    expect(r.groups[0]?.rows.map((x) => x.title)).toEqual(['Aaa', 'Cytryna', 'Ćma']);
  });
});

describe('arrangeResults filters', () => {
  const colourItems = [
    p('KLAPKA iPhone 13 CZARNA', 50, 'PLN', 'netto', true),
    p('KLAPKA iPhone 13 SZARA', 60, 'PLN', 'netto', true),
    p('LCD iPhone 13 + RAMKA BLACK', 70, 'PLN', 'netto', true),
    p('LCD iPhone 13 (Demontaż) Grade A', 80, 'PLN', 'netto', true),
    p('LCD iPhone 13 Genuine', 90, 'PLN', 'netto', true, { qualityHint: 'zamiennik' }),
    p('LCD iPhone 13 Oryginał', 95, 'PLN', 'netto', true),
  ];
  const titles = (o: Partial<ArrangeOptions>) =>
    arrangeResults(colourItems, { ...loose, ...o }).groups.flatMap((g) => g.rows.map((x) => x.title));

  it('filters by a text prefix', () => {
    const t = titles({ filters: withFilters({ text: 'czar' }) });
    expect(t).toContain('KLAPKA iPhone 13 CZARNA');
    expect(t).not.toContain('KLAPKA iPhone 13 SZARA');
  });
  it('matches every phrase token as a title token prefix, ignoring diacritics', () => {
    expect(titles({ filters: withFilters({ text: 'ram blac' }) })).toEqual(['LCD iPhone 13 + RAMKA BLACK']);
  });
  it('filters by quality and counts what was hidden', () => {
    const r = arrangeResults(colourItems, { ...loose, filters: withFilters({ quality: ['oryginal'] }) });
    const t = r.groups.flatMap((g) => g.rows.map((x) => x.title));
    expect(t).not.toContain('LCD iPhone 13 (Demontaż) Grade A');
    expect(t).toContain('LCD iPhone 13 Oryginał');
    expect(r.hidden.filtered).toBe(colourItems.length - t.length);
    expect(r.hidden.filtered).toBeGreaterThan(0);
  });
  it('prefers qualityHint over the title classification', () => {
    const r = arrangeResults(colourItems, loose);
    const row = r.groups[0]?.rows.find((x) => x.title.endsWith('Genuine'));
    expect(row?.quality).toBe('zamiennik');
  });
  it('lets a used title win over an original hint', () => {
    const items = [p('LCD iPhone 13 (Refurbished)', 90, 'PLN', 'netto', true, { qualityHint: 'oryginal' })];
    expect(arrangeResults(items, loose).groups[0]?.rows[0]?.quality).toBe('uzywany');
  });
  it('filters by colour, hiding rows with no recognised colour', () => {
    expect(titles({ filters: withFilters({ colors: ['czarny'] }) }).sort()).toEqual([
      'KLAPKA iPhone 13 CZARNA',
      'LCD iPhone 13 + RAMKA BLACK',
    ]);
  });
  it('filters by price range on PLN rows and hides other groups', () => {
    const mixed = [
      p('M 1', 99, 'PLN', 'netto', true),
      p('M 2', 100, 'PLN', 'netto', true),
      p('M 3', 140, 'PLN', 'netto', true),
      p('M 4', 141, 'PLN', 'netto', true),
      p('M 5', 120, 'EUR', 'netto', true),
      p('M 6', 120, 'PLN', 'nieznane', true),
      p('M 7', null, 'PLN', 'nieznane', null),
    ];
    const r = arrangeResults(mixed, { ...loose, query: 'm', filters: withFilters({ priceMin: 100, priceMax: 140 }) });
    expect(r.groups.map((g) => g.key)).toEqual(['pln']);
    expect(r.groups[0]?.rows.map((x) => x.displayAmount)).toEqual([100, 140]);
    expect(r.hidden.filtered).toBe(5);
  });
  it('compares the price range against the brutto displayAmount', () => {
    const r = arrangeResults(
      [p('N 1', 100, 'PLN', 'netto', true), p('N 2', 129, 'PLN', 'netto', true)],
      { ...loose, query: 'n', compareVat: 'brutto', filters: withFilters({ priceMin: 100, priceMax: 140 }) },
    );
    expect(r.groups[0]?.rows.map((x) => x.displayAmount)).toEqual([123]);
    expect(r.hidden.filtered).toBe(1);
  });
  it('counts facets before the quality, colour and price filters', () => {
    const r = arrangeResults(colourItems, {
      ...loose,
      filters: withFilters({ quality: ['oryginal'], colors: ['szary'], priceMin: 1, priceMax: 2 }),
    });
    expect(r.facets.quality).toEqual({ oryginal: 1, uzywany: 1, zamiennik: 1, nieznana: 3 });
    expect(r.facets.colors.czarny).toBe(2);
    expect(r.facets.colors.szary).toBe(1);
    expect(Object.keys(r.facets.colors)).not.toContain('zloty');
  });
  it('counts rows removed by the text filter as filtered', () => {
    const r = arrangeResults(colourItems, { ...loose, filters: withFilters({ text: 'zzzz' }) });
    expect(r.groups).toEqual([]);
    expect(r.hidden.filtered).toBe(colourItems.length);
    expect(r.hidden.notMatching).toBe(0);
  });
  it('counts facets after the text filter', () => {
    const r = arrangeResults(colourItems, { ...loose, filters: withFilters({ text: 'klapka' }) });
    expect(r.facets.colors.czarny).toBe(1);
  });
});
