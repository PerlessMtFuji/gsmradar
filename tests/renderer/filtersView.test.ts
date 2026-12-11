// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createFilterBar, readFilters, renderFilters } from '../../src/renderer/filtersView';
import { NO_FILTERS, type Arranged, type Filters } from '../../src/shared/arrange';

const facets = (colors: Arranged['facets']['colors'] = {}): Arranged['facets'] => ({ colors });
const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

function bar(f: Arranged['facets'] = facets(), filters = NO_FILTERS): HTMLElement {
  const el = document.createElement('section');
  renderFilters(el, f, filters);
  return el;
}
const input = (el: HTMLElement, name: string) => el.querySelector<HTMLInputElement>(`input[name=${name}]`)!;

describe('renderFilters', () => {
  it('has no quality toggles', () => {
    const el = bar(facets({ czarny: 3 }));
    expect(el.querySelector('button[data-quality]')).toBeNull();
    expect(el.textContent).not.toContain('Jakość');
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
    const el = bar(facets({ czarny: 3 }), { colors: ['czarny'], priceMin: 10, priceMax: null, text: 'lcd' });
    expect(el.querySelector('button[data-color=czarny]')?.getAttribute('aria-pressed')).toBe('true');
    expect(input(el, 'priceMin').value).toBe('10');
    expect(input(el, 'text').value).toBe('lcd');
  });

  it('keeps a pressed colour visible even when none of the rows has it any more', () => {
    const el = bar(facets({ zolty: 1 }), { ...NO_FILTERS, colors: ['czarny'] });
    const czarny = el.querySelector('button[data-color=czarny]');
    expect(czarny?.getAttribute('aria-pressed')).toBe('true');
    expect(text(czarny)).toBe('czarny 0');
  });
});

describe('readFilters', () => {
  it('reads pressed buttons and fields', () => {
    const el = bar(facets({ czarny: 3 }));
    el.querySelector('button[data-color=czarny]')!.setAttribute('aria-pressed', 'true');
    input(el, 'priceMin').value = '100,5';
    input(el, 'priceMax').value = '';
    input(el, 'text').value = ' czar ';
    expect(readFilters(el)).toEqual({ colors: ['czarny'], priceMin: 100.5, priceMax: null, text: 'czar' });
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

describe('createFilterBar', () => {
  /** Mounts a bar wired like the app: every change re-renders with fresh counts at once. */
  function mount(f: Arranged['facets'] = facets({ czarny: 3 })) {
    const el = document.createElement('section');
    document.body.replaceChildren(el);
    const changes: Filters[] = [];
    const filterBar = createFilterBar(el, (filters) => {
      changes.push(filters);
      filterBar.update(f, filters);
    });
    filterBar.update(f, NO_FILTERS);
    return { el, changes, filterBar };
  }
  const type = (field: HTMLInputElement, value: string) => {
    field.focus();
    field.value = value;
    field.setSelectionRange(value.length, value.length);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const click = (node: Element | null) => (node as HTMLElement).click();

  it('keeps what is being typed, trailing space included', () => {
    const { el, changes } = mount();
    type(input(el, 'text'), 'lcd ');
    expect(input(el, 'text').value).toBe('lcd ');
    expect(document.activeElement).toBe(input(el, 'text'));
    expect(input(el, 'text').selectionStart).toBe(4);
    expect(changes.at(-1)?.text).toBe('lcd');
  });

  it('keeps a price typed up to the decimal comma', () => {
    const { el, changes } = mount();
    type(input(el, 'priceMin'), '100,');
    expect(input(el, 'priceMin').value).toBe('100,');
    expect(changes.at(-1)?.priceMin).toBe(100);
    type(input(el, 'priceMax'), '-');
    expect(input(el, 'priceMax').value).toBe('-');
    expect(changes.at(-1)?.priceMax).toBeNull();
  });

  it('presses and releases a toggle on click', () => {
    const { el, changes } = mount();
    click(el.querySelector('button[data-color=czarny]'));
    expect(el.querySelector('button[data-color=czarny]')?.getAttribute('aria-pressed')).toBe('true');
    expect(changes.at(-1)?.colors).toEqual(['czarny']);
    click(el.querySelector('button[data-color=czarny]'));
    expect(el.querySelector('button[data-color=czarny]')?.getAttribute('aria-pressed')).toBe('false');
    expect(changes.at(-1)?.colors).toEqual([]);
  });

  it('keeps keyboard focus on a toggle after it is redrawn', () => {
    const { el } = mount();
    const button = el.querySelector<HTMLButtonElement>('button[data-color=czarny]')!;
    button.focus();
    click(button);
    expect(document.activeElement).toBe(el.querySelector('button[data-color=czarny]'));
    expect(document.activeElement).not.toBe(button);
  });

  it('keeps typed text when a toggle is clicked', () => {
    const { el, changes } = mount();
    type(input(el, 'text'), 'lcd ');
    click(el.querySelector('button[data-color=czarny]'));
    expect(input(el, 'text').value).toBe('lcd ');
    expect(changes.at(-1)).toEqual({ ...NO_FILTERS, colors: ['czarny'], text: 'lcd' });
  });

  it('updates the counts without touching the fields', () => {
    const { el, filterBar } = mount();
    type(input(el, 'text'), 'lcd ');
    filterBar.update({ colors: { bialy: 5 } }, { ...NO_FILTERS, text: 'lcd' });
    expect(text(el.querySelector('button[data-color=bialy]'))).toBe('biały 5');
    expect(el.querySelector('button[data-color=czarny]')).toBeNull();
    expect(input(el, 'text').value).toBe('lcd ');
  });

  it('clears everything from its own button', () => {
    const { el, changes } = mount();
    click(el.querySelector('button[data-color=czarny]'));
    type(input(el, 'priceMin'), '10');
    click(el.querySelector('button.clear-filters'));
    expect(el.querySelector('[aria-pressed="true"]')).toBeNull();
    expect(input(el, 'priceMin').value).toBe('');
    expect(changes.at(-1)).toEqual(NO_FILTERS);
  });

  it('offers "Wyczyść filtry" only while a filter is set', () => {
    const { el } = mount();
    const clear = () => el.querySelector<HTMLButtonElement>('button.clear-filters')!;
    expect(clear().disabled).toBe(true);

    click(el.querySelector('button[data-color=czarny]'));
    expect(clear().disabled).toBe(false);
    click(el.querySelector('button[data-color=czarny]'));
    expect(clear().disabled).toBe(true);

    type(input(el, 'priceMax'), '200');
    expect(clear().disabled).toBe(false);
    type(input(el, 'priceMax'), '');
    expect(clear().disabled).toBe(true);

    type(input(el, 'text'), 'oled');
    expect(clear().disabled).toBe(false);
    click(clear());
    expect(clear().disabled).toBe(true);
  });

  it('resets to no filters on request', () => {
    const { el, filterBar } = mount();
    click(el.querySelector('button[data-color=czarny]'));
    type(input(el, 'text'), 'lcd');
    filterBar.reset();
    expect(el.querySelector('[aria-pressed="true"]')).toBeNull();
    expect(input(el, 'text').value).toBe('');
  });
});

describe('price fields', () => {
  const read = (v: string) => {
    const el = bar();
    input(el, 'priceMin').value = v;
    return readFilters(el).priceMin;
  };
  it('parses spaces and thousands separators', () => {
    expect(read('1 200')).toBe(1200);
    expect(read('1 200,50')).toBe(1200.5);
    expect(read('1.200,50')).toBe(1200.5);
    expect(read('12,5')).toBe(12.5);
    expect(read('12.5')).toBe(12.5);
    expect(read('abc')).toBeNull();
  });
  it('shows the currency after the range and one price caption', () => {
    const el = bar();
    const group = input(el, 'priceMax').parentElement!;
    expect(text(group)).toContain('zł');
    expect(group.contains(input(el, 'priceMin'))).toBe(true);
    expect(text(group)).toContain('Cena:');
    expect(group.contains(input(el, 'text'))).toBe(false);
  });
});
