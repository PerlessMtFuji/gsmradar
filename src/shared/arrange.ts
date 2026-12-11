import { classifyQuality, COLOR_FAMILIES, detectColors } from './classify';
import { createMatcher } from './filter';
import { withPartWords } from './partWords';
import { convertVat } from './price';
import { tokenize } from './text';
import type { ColorFamily, Lexicon, Product, Quality, SortKey } from './types';

export interface Filters {
  /** Empty = no filter. */
  colors: ColorFamily[];
  priceMin: number | null;
  priceMax: number | null;
  text: string;
}

export const NO_FILTERS: Filters = { colors: [], priceMin: null, priceMax: null, text: '' };

export interface Row extends Product {
  /** Amount to show and sort by; PLN prices are converted to the compared VAT mode. */
  displayAmount: number | null;
  converted: boolean;
  /** A used title wins; otherwise qualityHint ?? classifyQuality(title). */
  quality: Quality;
  colors: ColorFamily[];
}

export interface ResultGroup {
  key: string;
  label: string;
  rows: Row[];
}

export interface ResultSection {
  quality: Quality;
  /** Offers in the section after filters. */
  count: number;
  /** Lowest displayAmount of the 'pln' group among rows with inStock !== false; null when there is none. */
  from: number | null;
  /** Order: 'pln', 'cur:*', 'vat-unknown', 'no-price'. */
  groups: ResultGroup[];
}

export interface ArrangeOptions {
  query: string;
  lexicon: Lexicon;
  onlyMatching: boolean;
  compareVat: 'netto' | 'brutto';
  sort: SortKey;
  availableFirst: boolean;
  storeNames: Map<string, string>;
  filters: Filters;
}

export interface Arranged {
  /** Order: oryginal, zamiennik, uzywany, nieznana; empty ones omitted. */
  sections: ResultSection[];
  hidden: { notMatching: number; filtered: number };
  facets: { colors: Partial<Record<ColorFamily, number>> };
}

const SECTION_ORDER: Quality[] = ['oryginal', 'zamiennik', 'uzywany', 'nieznana'];

const stockRank = (inStock: boolean | null): number => (inStock === true ? 0 : inStock === null ? 1 : 2);

/**
 * Groups products so that only comparable prices are sorted against each other:
 * PLN with known VAT (converted to one mode), each foreign currency, PLN with
 * unknown VAT, and products whose price could not be read.
 */
export function arrangeResults(products: Product[], o: ArrangeOptions): Arranged {
  const matches = createMatcher(o.query, withPartWords(o.lexicon));
  const kept = o.onlyMatching ? products.filter((p) => matches(p.title)) : products;
  const notMatching = products.length - kept.length;

  const textTokens = tokenize(o.filters.text);
  const textKept =
    textTokens.length === 0
      ? kept
      : kept.filter((p) => {
          const words = tokenize(p.title);
          return textTokens.every((t) => words.some((w) => w.startsWith(t)));
        });

  const textDropped = kept.length - textKept.length;

  const facets: Arranged['facets'] = { colors: {} };
  const rowsBy: { key: string; label: string; row: Row }[] = [];
  for (const p of textKept) {
    const { amount, currency, vatMode } = p.price;
    const fromTitle = classifyQuality(p.title);
    const quality = fromTitle === 'uzywany' ? 'uzywany' : (p.qualityHint ?? fromTitle);
    const colors = detectColors(p.title);
    const extra = { quality, colors };
    for (const c of colors) facets.colors[c] = (facets.colors[c] ?? 0) + 1;

    if (amount === null) {
      rowsBy.push({ key: 'no-price', label: 'Bez odczytanej ceny', row: { ...p, ...extra, displayAmount: null, converted: false } });
    } else if (currency !== 'PLN') {
      rowsBy.push({ key: `cur:${currency}`, label: `Ceny w ${currency}`, row: { ...p, ...extra, displayAmount: amount, converted: false } });
    } else if (vatMode === 'nieznane') {
      rowsBy.push({ key: 'vat-unknown', label: 'Netto/brutto? — nie wiadomo', row: { ...p, ...extra, displayAmount: amount, converted: false } });
    } else {
      rowsBy.push({
        key: 'pln',
        label: '',
        row: { ...p, ...extra, displayAmount: convertVat(amount, vatMode, o.compareVat), converted: vatMode !== o.compareVat },
      });
    }
  }
  // Keep the facet keys in the canonical colour order, without empty families.
  facets.colors = Object.fromEntries(COLOR_FAMILIES.filter((c) => facets.colors[c]).map((c) => [c, facets.colors[c]]));

  const { colors: cf, priceMin, priceMax } = o.filters;
  const priceFiltered = priceMin !== null || priceMax !== null;
  const passes = ({ key, row }: { key: string; row: Row }): boolean => {
    if (cf.length > 0 && !row.colors.some((c) => cf.includes(c))) return false;
    if (priceFiltered) {
      if (key !== 'pln' || row.displayAmount === null) return false;
      if (priceMin !== null && row.displayAmount < priceMin) return false;
      if (priceMax !== null && row.displayAmount > priceMax) return false;
    }
    return true;
  };

  const buckets = new Map<Quality, Map<string, ResultGroup>>();
  let filtered = textDropped;
  for (const entry of rowsBy) {
    if (!passes(entry)) {
      filtered++;
      continue;
    }
    let groupsOfQuality = buckets.get(entry.row.quality);
    if (!groupsOfQuality) buckets.set(entry.row.quality, (groupsOfQuality = new Map()));
    let group = groupsOfQuality.get(entry.key);
    if (!group) groupsOfQuality.set(entry.key, (group = { key: entry.key, label: entry.label, rows: [] }));
    group.rows.push(entry.row);
  }

  const order = (key: string): string =>
    key === 'pln' ? '0' : key.startsWith('cur:') ? `1${key}` : key === 'vat-unknown' ? '2' : '3';

  const storeName = (r: Row): string => o.storeNames.get(r.storeId) ?? r.storeId;
  const priceAsc = (a: Row, b: Row): number => (a.displayAmount ?? 0) - (b.displayAmount ?? 0);
  const byKey = (a: Row, b: Row): number => {
    switch (o.sort) {
      case 'price-desc':
        return -priceAsc(a, b);
      case 'store':
        return storeName(a).localeCompare(storeName(b), 'pl') || priceAsc(a, b);
      case 'title':
        return a.title.localeCompare(b.title, 'pl') || priceAsc(a, b);
      default:
        return priceAsc(a, b);
    }
  };
  const sections: ResultSection[] = [];
  for (const quality of SECTION_ORDER) {
    const found = buckets.get(quality);
    if (!found) continue;
    const groups = [...found.values()].sort((a, b) => order(a.key).localeCompare(order(b.key)));
    for (const g of groups) {
      g.rows.sort((a, b) => {
        if (o.availableFirst && stockRank(a.inStock) !== stockRank(b.inStock)) {
          return stockRank(a.inStock) - stockRank(b.inStock);
        }
        return byKey(a, b);
      });
    }
    const comparable = groups
      .find((g) => g.key === 'pln')
      ?.rows.filter((r) => r.inStock !== false)
      .map((r) => r.displayAmount ?? Infinity);
    const from = comparable && comparable.length > 0 ? Math.min(...comparable) : null;
    sections.push({ quality, count: groups.reduce((n, g) => n + g.rows.length, 0), from, groups });
  }
  return { sections, hidden: { notMatching, filtered }, facets };
}
