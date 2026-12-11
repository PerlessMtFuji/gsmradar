import type { ResultSection } from './arrange';
import type { Quality } from './types';

export interface PriceMark {
  amount: number;
  quality: Quality;
  storeId: string;
}

export interface PriceScale {
  min: number;
  max: number;
  ticks: number[];
  marks: PriceMark[];
}

const MAX_INTERVALS = 7;

/** Marks of the comparable ('pln' group) offers that are not out of stock, from every section. */
export function scaleMarks(sections: ResultSection[]): PriceMark[] {
  const marks: PriceMark[] = [];
  for (const s of sections) {
    const pln = s.groups.find((g) => g.key === 'pln');
    for (const r of pln?.rows ?? []) {
      if (r.inStock === false || r.displayAmount === null) continue;
      marks.push({ amount: r.displayAmount, quality: r.quality, storeId: r.storeId });
    }
  }
  return marks;
}

/** Steps 1, 2, 5, 10, 20, 50, 100, ... */
function* steps(): Generator<number> {
  for (let decade = 1; ; decade *= 10) {
    yield decade;
    yield decade * 2;
    yield decade * 5;
  }
}

/** Null for fewer than two marks. */
export function priceScale(marks: PriceMark[]): PriceScale | null {
  if (marks.length < 2) return null;
  const amounts = marks.map((m) => m.amount);
  const lo = Math.min(...amounts);
  const hi = Math.max(...amounts);

  let step = 1;
  for (step of steps()) {
    if (Math.ceil(hi / step) - Math.floor(lo / step) <= MAX_INTERVALS) break;
  }
  const first = Math.floor(lo / step);
  let last = Math.ceil(hi / step);
  if (last === first) last = first + 1;

  // Multiply integers by the step instead of adding it repeatedly, so ticks stay exact.
  const ticks: number[] = [];
  for (let i = first; i <= last; i++) ticks.push(i * step);
  return { min: first * step, max: last * step, ticks, marks };
}
