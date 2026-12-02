import type { Arranged, Filters } from '../shared/arrange';
import { COLOR_FAMILIES, COLOR_LABELS, QUALITY_LABELS } from '../shared/classify';
import type { ColorFamily, Quality } from '../shared/types';

// Labels are written through textContent only — never as markup.

const QUALITIES = Object.keys(QUALITY_LABELS) as Quality[];

function toggle(attr: 'quality' | 'color', value: string, label: string, count: number, pressed: boolean): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset[attr] = value;
  button.setAttribute('aria-pressed', String(pressed));
  const counter = document.createElement('span');
  counter.className = 'count';
  counter.textContent = String(count);
  button.append(label, ' ', counter);
  return button;
}

function row(caption: string, ...children: HTMLElement[]): HTMLDivElement {
  const div = document.createElement('div');
  div.className = 'filter-row';
  const span = document.createElement('span');
  span.className = 'filter-caption';
  span.textContent = caption;
  div.append(span, ...children);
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

export function renderFilters(container: HTMLElement, facets: Arranged['facets'], filters: Filters): void {
  const rows: HTMLElement[] = [
    row(
      'Jakość:',
      ...QUALITIES.map((q) => toggle('quality', q, QUALITY_LABELS[q], facets.quality[q], filters.quality.includes(q))),
    ),
  ];

  const colors = COLOR_FAMILIES.filter((c) => (facets.colors[c] ?? 0) > 0);
  if (colors.length > 0) {
    rows.push(
      row('Kolor:', ...colors.map((c) => toggle('color', c, COLOR_LABELS[c], facets.colors[c] ?? 0, filters.colors.includes(c)))),
    );
  }

  const text = field('text', 'Szukaj w wynikach', filters.text);
  text.type = 'search';
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.className = 'clear-filters';
  clear.textContent = 'Wyczyść filtry';
  rows.push(row('Cena:', priceField('priceMin', 'od', filters.priceMin), priceField('priceMax', 'do', filters.priceMax), text, clear));

  container.replaceChildren(...rows);
}

function readPrice(container: HTMLElement, name: string): number | null {
  const raw = container.querySelector<HTMLInputElement>(`input[name=${name}]`)?.value.trim().replace(',', '.') ?? '';
  if (raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function pressed<T extends string>(container: HTMLElement, attr: 'quality' | 'color'): T[] {
  return [...container.querySelectorAll<HTMLButtonElement>(`button[data-${attr}][aria-pressed="true"]`)].map(
    (b) => b.dataset[attr] as T,
  );
}

export function readFilters(container: HTMLElement): Filters {
  return {
    quality: pressed<Quality>(container, 'quality'),
    colors: pressed<ColorFamily>(container, 'color'),
    priceMin: readPrice(container, 'priceMin'),
    priceMax: readPrice(container, 'priceMax'),
    text: container.querySelector<HTMLInputElement>('input[name=text]')?.value.trim() ?? '',
  };
}
