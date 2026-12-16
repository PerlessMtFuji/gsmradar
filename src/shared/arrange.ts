import { classifyQuality, COLOR_FAMILIES, detectColors } from './classify';
import { createMatcher } from './filter';
import { PHONES } from './phonesData';
import { withPartWords } from './partWords';
import { convertVat } from './price';
import { stockLevel, type StockLevel } from './stock';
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
  /** Leave out what the store says is out of stock; an offer whose stock is not known stays. Default false. */
  onlyAvailable?: boolean;
  /** Default true: words of one synonym group count as the same. */
  synonyms?: boolean;
  /** Default true: another variant of the model asked for does not match. */
  variants?: boolean;
  compareVat: 'netto' | 'brutto';
  sort: SortKey;
  storeNames: Map<string, string>;
  filters: Filters;
}

export interface Arranged {
  /** Order: oryginal, zamiennik, uzywany; empty ones omitted. */
  sections: ResultSection[];
  hidden: { notMatching: number; unavailable: number; filtered: number };
  facets: { colors: Partial<Record<ColorFamily, number>> };
}

const SECTION_ORDER: Quality[] = ['oryginal', 'zamiennik', 'uzywany'];

const STOCK_RANK: Record<StockLevel, number> = { available: 0, last: 0, unknown: 1, delayed: 2, out: 3 };
const stockRank = (p: Product): number => STOCK_RANK[stockLevel(p.inStock, p.availabilityText).level];

/**
 * Groups products so that only comparable prices are sorted against each other:
 * PLN with known VAT (converted to one mode), each foreign currency, PLN with
 * unknown VAT, and products whose price could not be read. The groups are then
 * split into sections by quality (oryginal, zamiennik, uzywany).
 */
export function arrangeResults(products: Product[], o: ArrangeOptions): Arranged {
  const matches = createMatcher(
    o.query,
    o.synonyms === false ? { ...o.lexicon, synonyms: [] } : withPartWords(o.lexicon),
    PHONES,
    { variants: o.variants !== false },
  );
  const matching = o.onlyMatching ? products.filter((p) => matches(p.title)) : products;
  const notMatching = products.length - matching.length;
  const kept = o.onlyAvailable ? matching.filter((p) => stockLevel(p.inStock, p.availabilityText).level !== 'out') : matching;
  const unavailable = matching.length - kept.length;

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
        // With the unavailable offers in the list, what can be bought comes first.
        if (!o.onlyAvailable && stockRank(a) !== stockRank(b)) {
          return stockRank(a) - stockRank(b);
        }
        return byKey(a, b);
      });
    }
    const comparable = groups
      .find((g) => g.key === 'pln')
      ?.rows.filter((r) => r.inStock !== false)
      .flatMap((r) => (r.displayAmount === null ? [] : [r.displayAmount]));
    const from = comparable && comparable.length > 0 ? Math.min(...comparable) : null;
    sections.push({ quality, count: groups.reduce((n, g) => n + g.rows.length, 0), from, groups });
  }
  return { sections, hidden: { notMatching, unavailable, filtered }, facets };
}
