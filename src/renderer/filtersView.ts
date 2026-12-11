import { NO_FILTERS, type Arranged, type Filters } from '../shared/arrange';
import { COLOR_FAMILIES, COLOR_LABELS } from '../shared/classify';
import type { ColorFamily } from '../shared/types';

// Labels are written through textContent only — never as markup.

function toggle(value: string, label: string, count: number, pressed: boolean): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset['color'] = value;
  button.setAttribute('aria-pressed', String(pressed));
  const counter = document.createElement('span');
  counter.className = 'count';
  counter.textContent = String(count);
  button.append(label, ' ', counter);
  return button;
}

function caption(text: string): HTMLSpanElement {
  const span = document.createElement('span');
  span.className = 'filter-caption';
  span.textContent = text;
  return span;
}

function row(label: string, kind: 'toggles' | 'fields', ...children: (HTMLElement | string)[]): HTMLDivElement {
  const div = document.createElement('div');
  div.className = `filter-row filter-${kind}`;
  div.append(...(label ? [caption(label)] : []), ...children);
  return div;
}

function field(name: string, placeholder: string, value: string): HTMLInputElement {
  const input = document.createElement('input');
  input.name = name;
  input.placeholder = placeholder;
  input.value = value;
  return input;
}

/** Price field: plain text with a decimal keypad, so a comma is not rejected by the browser. */
function priceField(name: string, placeholder: string, value: number | null): HTMLInputElement {
  const input = field(name, placeholder, value === null ? '' : String(value));
  input.type = 'text';
  input.inputMode = 'decimal';
  return input;
}

/** The colour row, when there is anything to show. */
function toggleRows(facets: Arranged['facets'], filters: Filters): HTMLElement[] {
  const rows: HTMLElement[] = [];
  // A pressed colour stays visible at 0, otherwise it would filter with no visible cause.
  const colors = COLOR_FAMILIES.filter((c) => (facets.colors[c] ?? 0) > 0 || filters.colors.includes(c));
  if (colors.length > 0) {
    rows.push(
      row(
        'Kolor:',
        'toggles',
        ...colors.map((c) => toggle(c, COLOR_LABELS[c], facets.colors[c] ?? 0, filters.colors.includes(c))),
      ),
    );
  }
  return rows;
}

function fieldsRow(filters: Filters): HTMLElement {
  const text = field('text', 'Szukaj w wynikach', filters.text);
  text.type = 'search';
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'clear-filters';
  clear.textContent = 'Wyczyść filtry';
  const prices = document.createElement('span');
  prices.className = 'filter-prices';
  prices.append(
    caption('Cena:'),
    priceField('priceMin', 'od', filters.priceMin),
    ' – ',
    priceField('priceMax', 'do', filters.priceMax),
    ' zł',
  );
  return row('', 'fields', prices, text, clear);
}

/**
 * "Wyczyść filtry" has something to clear only while a toggle is pressed or a field holds text
 * (text that is not a valid price included: it still sits in the field).
 */
function syncClear(container: HTMLElement): void {
  const clear = container.querySelector<HTMLButtonElement>('button.clear-filters');
  if (!clear) return;
  const pressed = container.querySelector('button[aria-pressed="true"]') !== null;
  const typed = [...container.querySelectorAll<HTMLInputElement>('.filter-fields input')].some((i) => i.value.trim() !== '');
  clear.disabled = !pressed && !typed;
}

export function renderFilters(container: HTMLElement, facets: Arranged['facets'], filters: Filters): void {
  container.replaceChildren(...toggleRows(facets, filters), fieldsRow(filters));
  syncClear(container);
}

export interface FilterBar {
  /** New counts after a render: redraws the toggles only, never the fields being typed in. */
  update(facets: Arranged['facets'], filters: Filters): void;
  /** Back to no filters (new search, "wyczyść filtry" under the results); does not report a change. */
  reset(): void;
}

const EMPTY_FACETS: Arranged['facets'] = { colors: {} };

/**
 * Owns the filter bar: reports every change through `onChange`. The fields keep
 * the raw text the user typed ("lcd ", "100,"); only the parsed value is reported.
 */
export function createFilterBar(container: HTMLElement, onChange: (filters: Filters) => void): FilterBar {
  let facets = EMPTY_FACETS;

  container.addEventListener('input', () => {
    syncClear(container);
    onChange(readFilters(container));
  });
  container.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    const toggleButton = target.closest<HTMLButtonElement>('button[aria-pressed]');
    if (toggleButton) {
      toggleButton.setAttribute('aria-pressed', String(toggleButton.getAttribute('aria-pressed') !== 'true'));
      syncClear(container);
      onChange(readFilters(container));
    } else if (target.closest('.clear-filters')) {
      renderFilters(container, facets, NO_FILTERS);
      onChange(NO_FILTERS);
    }
  });

  return {
    update(next, filters) {
      facets = next;
      const fields = container.querySelector('.filter-fields');
      if (!fields) {
        renderFilters(container, facets, filters);
        return;
      }
      // Keep keyboard focus on the toggle that was just pressed.
      const active = document.activeElement instanceof HTMLButtonElement && container.contains(document.activeElement)
        ? document.activeElement
        : null;
      const selector = active?.dataset['color'] ? `button[data-color="${active.dataset['color']}"]` : null;
      container.querySelectorAll('.filter-toggles').forEach((r) => r.remove());
      fields.before(...toggleRows(facets, filters));
      syncClear(container);
      if (selector) container.querySelector<HTMLButtonElement>(selector)?.focus();
    },
    reset() {
      renderFilters(container, facets, NO_FILTERS);
    },
  };
}

function readPrice(container: HTMLElement, name: string): number | null {
  let raw = container.querySelector<HTMLInputElement>(`input[name=${name}]`)?.value.replace(/[\s\u00a0]+/g, '') ?? '';
  if (raw === '') return null;
  // "1.200,50": the dot is a thousands separator when a comma is present too.
  raw = raw.includes('.') && raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(',', '.');
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function pressedColors(container: HTMLElement): ColorFamily[] {
  return [...container.querySelectorAll<HTMLButtonElement>(`button[data-color][aria-pressed="true"]`)].map(
    (b) => b.dataset['color'] as ColorFamily,
  );
}

export function readFilters(container: HTMLElement): Filters {
  return {
    colors: pressedColors(container),
    priceMin: readPrice(container, 'priceMin'),
    priceMax: readPrice(container, 'priceMax'),
    text: container.querySelector<HTMLInputElement>('input[name=text]')?.value.trim() ?? '',
  };
}
