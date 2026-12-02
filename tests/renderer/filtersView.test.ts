// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readFilters, renderFilters } from '../../src/renderer/filtersView';
import { NO_FILTERS, type Arranged } from '../../src/shared/arrange';

const facets = (colors: Arranged['facets']['colors'] = {}): Arranged['facets'] => ({
  quality: { oryginal: 12, uzywany: 2, zamiennik: 7, nieznana: 4 },
  colors,
});
const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

function bar(f: Arranged['facets'] = facets(), filters = NO_FILTERS): HTMLElement {
  const el = document.createElement('section');
  renderFilters(el, f, filters);
  return el;
}
const input = (el: HTMLElement, name: string) => el.querySelector<HTMLInputElement>(`input[name=${name}]`)!;

describe('renderFilters', () => {
  it('shows four quality toggles with their counts', () => {
    const buttons = [...bar().querySelectorAll<HTMLButtonElement>('button[data-quality]')];
    expect(buttons.map((b) => b.dataset['quality'])).toEqual(['oryginal', 'uzywany', 'zamiennik', 'nieznana']);
    expect(text(buttons[0]!)).toBe('Oryginał 12');
    expect(buttons.every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
  });

  it('shows no colour row when no colour was found', () => {
    const el = bar(facets({}));
    expect(el.querySelector('button[data-color]')).toBeNull();
    expect(el.textContent).not.toContain('Kolor:');
  });

  it('shows only colours that occur', () => {
    const buttons = [...bar(facets({ czarny: 3, zolty: 0 })).querySelectorAll('button[data-color]')];
    expect(buttons.map(text)).toEqual(['czarny 3']);
  });

  it('starts with nothing pressed and empty fields', () => {
    const el = bar(facets({ czarny: 3 }), NO_FILTERS);
    expect(el.querySelector('[aria-pressed="true"]')).toBeNull();
    expect(input(el, 'priceMin').value).toBe('');
    expect(input(el, 'priceMax').value).toBe('');
    expect(input(el, 'text').value).toBe('');
    expect(el.querySelector('button.clear-filters')?.textContent).toBe('Wyczyść filtry');
  });

  it('shows the given filters as pressed buttons and filled fields', () => {
    const el = bar(facets({ czarny: 3 }), { quality: ['zamiennik'], colors: ['czarny'], priceMin: 10, priceMax: null, text: 'lcd' });
    expect(el.querySelector('button[data-quality=zamiennik]')?.getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('button[data-color=czarny]')?.getAttribute('aria-pressed')).toBe('true');
    expect(input(el, 'priceMin').value).toBe('10');
    expect(input(el, 'text').value).toBe('lcd');
  });
});

describe('readFilters', () => {
  it('reads pressed buttons and fields', () => {
    const el = bar(facets({ czarny: 3 }));
    el.querySelector('button[data-quality=oryginal]')!.setAttribute('aria-pressed', 'true');
    el.querySelector('button[data-color=czarny]')!.setAttribute('aria-pressed', 'true');
    input(el, 'priceMin').value = '100,5';
    input(el, 'priceMax').value = '';
    input(el, 'text').value = ' czar ';
    expect(readFilters(el)).toEqual({ quality: ['oryginal'], colors: ['czarny'], priceMin: 100.5, priceMax: null, text: 'czar' });
  });

  it('treats a non-numeric price as no limit', () => {
    const el = bar();
    input(el, 'priceMax').value = 'abc';
    expect(readFilters(el).priceMax).toBeNull();
  });

  it('reads nothing from an empty bar', () => {
    expect(readFilters(bar())).toEqual(NO_FILTERS);
  });
});
