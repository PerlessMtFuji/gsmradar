import { createMatcher } from './filter';
import { convertVat } from './price';
import type { Lexicon, Product } from './types';

export interface Row extends Product {
  /** Amount to show and sort by; PLN prices are converted to the compared VAT mode. */
  displayAmount: number | null;
  converted: boolean;
}

export interface ResultGroup {
  key: string;
  label: string;
  rows: Row[];
}

export interface ArrangeOptions {
  query: string;
  lexicon: Lexicon;
  onlyMatching: boolean;
  availableFirst: boolean;
  compareVat: 'netto' | 'brutto';
}

const stockRank = (inStock: boolean | null): number => (inStock === true ? 0 : inStock === null ? 1 : 2);

/**
 * Groups products so that only comparable prices are sorted against each other:
 * PLN with known VAT (converted to one mode), each foreign currency, PLN with
 * unknown VAT, and products whose price could not be read.
 */
export function arrangeResults(products: Product[], o: ArrangeOptions): { groups: ResultGroup[]; hiddenCount: number } {
  const matches = createMatcher(o.query, o.lexicon);
  const kept = o.onlyMatching ? products.filter((p) => matches(p.title)) : products;

  const buckets = new Map<string, ResultGroup>();
  const put = (key: string, label: string, row: Row) => {
    let group = buckets.get(key);
    if (!group) buckets.set(key, (group = { key, label, rows: [] }));
    group.rows.push(row);
  };

  for (const p of kept) {
    const { amount, currency, vatMode } = p.price;
    if (amount === null) {
      put('no-price', 'Bez odczytanej ceny', { ...p, displayAmount: null, converted: false });
    } else if (currency !== 'PLN') {
      put(`cur:${currency}`, `Ceny w ${currency}`, { ...p, displayAmount: amount, converted: false });
    } else if (vatMode === 'nieznane') {
      put('vat-unknown', 'Netto/brutto? — nie wiadomo', { ...p, displayAmount: amount, converted: false });
    } else {
      put('pln', '', { ...p, displayAmount: convertVat(amount, vatMode, o.compareVat), converted: vatMode !== o.compareVat });
    }
  }

  const order = (key: string): string =>
    key === 'pln' ? '0' : key.startsWith('cur:') ? `1${key}` : key === 'vat-unknown' ? '2' : '3';
  const groups = [...buckets.values()].sort((a, b) => order(a.key).localeCompare(order(b.key)));

  for (const g of groups) {
    g.rows.sort((a, b) => {
      if (o.availableFirst && stockRank(a.inStock) !== stockRank(b.inStock)) {
        return stockRank(a.inStock) - stockRank(b.inStock);
      }
      return (a.displayAmount ?? 0) - (b.displayAmount ?? 0);
    });
  }
  return { groups, hiddenCount: products.length - kept.length };
}
