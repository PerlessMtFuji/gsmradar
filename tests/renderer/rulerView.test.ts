// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderRuler } from '../../src/renderer/rulerView';
import type { PriceScale } from '../../src/shared/priceScale';

const names = new Map([['gsmok', 'GSMOK']]);
const scale: PriceScale = {
  min: 100,
  max: 300,
  ticks: [100, 200, 300],
  marks: [
    { amount: 150, quality: 'oryginal', storeId: 'gsmok' },
    { amount: 250, quality: 'zamiennik', storeId: 'gsmok' },
  ],
};
const draw = (s: PriceScale | null, n = names) => {
  const el = document.createElement('div');
  renderRuler(el, s, n, 'netto');
  return el;
};

describe('renderRuler', () => {
  it('places ticks and marks by percentage', () => {
    const el = draw(scale);
    const ticks = [...el.querySelectorAll<HTMLElement>('.ruler span.tick')];
    expect(ticks.map((t) => t.style.left)).toEqual(['0%', '50%', '100%']);
    expect(ticks.map((t) => t.textContent)).toEqual(['100', '200', '300 zł']);
    const marks = [...el.querySelectorAll<HTMLElement>('.ruler i.mark')];
    expect(marks.map((m) => m.style.left)).toEqual(['25%', '75%']);
    expect(marks.map((m) => m.classList.contains(`mark-${m === marks[0] ? 'oryginal' : 'zamiennik'}`))).toEqual([true, true]);
    expect(marks[0]?.title).toBe('150,00 zł netto · oryginał · GSMOK');
    expect(marks[1]?.title).toBe('250,00 zł netto · zamiennik · GSMOK');
    expect(el.querySelector('.ruler')?.getAttribute('aria-hidden')).toBe('true');
    expect(el.hidden).toBe(false);
  });

  it('says in words what the marks mean, outside the hidden graphic', () => {
    const el = draw(scale);
    const key = el.querySelector<HTMLElement>('p.ruler-key');
    expect(key?.closest('[aria-hidden="true"]')).toBeNull();
    const items = [...(key?.querySelectorAll('span.key') ?? [])];
    expect(items.map((i) => i.textContent)).toEqual(['oryginał', 'zamiennik', 'używany', 'nierozpoznana']);
    expect(items.map((i) => i.querySelector('i.mark')?.className)).toEqual([
      'mark mark-oryginal',
      'mark mark-zamiennik',
      'mark mark-uzywany',
      'mark mark-nieznana',
    ]);
    expect(items.every((i) => i.querySelector('i.mark')?.getAttribute('aria-hidden') === 'true')).toBe(true);
    // Only the marks of offers sit on the ruler itself.
    expect(el.querySelectorAll('.ruler i.mark').length).toBe(2);
  });

  it('explains "≈" when a shown price is converted, naming the mode it came from', () => {
    const converted = (compareVat: 'netto' | 'brutto') => {
      const el = document.createElement('div');
      renderRuler(el, scale, names, compareVat, true);
      return el.querySelector('.key-converted')?.textContent;
    };
    expect(converted('brutto')).toBe('≈ przeliczone z netto');
    expect(converted('netto')).toBe('≈ przeliczone z brutto');
    expect(draw(scale).querySelector('.key-converted')).toBeNull();
  });

  it('hides itself without a scale', () => {
    const el = draw(scale);
    renderRuler(el, null, names, 'netto');
    expect(el.hidden).toBe(true);
    expect(el.querySelector('.ruler')).toBeNull();
    expect(el.querySelector('.ruler-key')).toBeNull();
  });

  it('writes the store name in the tooltip as text', () => {
    const el = draw(scale, new Map([['gsmok', '<b>x</b>']]));
    expect(el.querySelector('b')).toBeNull();
    expect(el.querySelector<HTMLElement>('i.mark')?.title).toContain('<b>x</b>');
  });
});
