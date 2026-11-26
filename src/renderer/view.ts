import { statusLabel } from '../core/runner';
import type { ResultGroup, Row } from '../shared/arrange';
import type { StoreStatus } from '../shared/types';

// Shop data is only ever written through textContent / dataset — never as markup.

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const money = (amount: number, currency: string): string =>
  new Intl.NumberFormat('pl-PL', { style: 'currency', currency }).format(amount).replace(/\u00a0/g, ' ');

function priceText(row: Row, groupKey: string, compareVat: 'netto' | 'brutto'): string {
  if (row.displayAmount === null) return row.price.text || '—';
  const amount = money(row.displayAmount, row.price.currency);
  if (groupKey === 'pln') return `${row.converted ? '≈ ' : ''}${amount} ${compareVat}`;
  if (groupKey === 'vat-unknown') return `${amount} netto/brutto?`;
  return row.price.vatMode === 'nieznane' ? amount : `${amount} ${row.price.vatMode}`;
}

function availabilityText(row: Row): string {
  if (row.availabilityText) return row.availabilityText;
  return row.inStock === true ? 'jest' : row.inStock === false ? 'brak' : '—';
}

export function renderResults(
  container: HTMLElement,
  arranged: { groups: ResultGroup[]; hiddenCount: number },
  storeNames: Map<string, string>,
  compareVat: 'netto' | 'brutto',
): void {
  container.replaceChildren();

  if (arranged.groups.length > 0) {
    const table = el('table', 'results');
    const head = el('tr');
    for (const title of ['Hurtownia', 'Nazwa', 'Cena', 'Dostępność']) head.append(el('th', undefined, title));
    const thead = el('thead');
    thead.append(head);
    const tbody = el('tbody');

    for (const group of arranged.groups) {
      if (group.label) {
        const heading = el('tr', 'group-heading');
        const cell = el('td', undefined, group.label);
        cell.colSpan = 4;
        heading.append(cell);
        tbody.append(heading);
      }
      for (const row of group.rows) {
        const tr = el('tr', 'result');
        tr.dataset['storeId'] = row.storeId;
        tr.dataset['url'] = row.url;
        if (row.inStock === false) tr.classList.add('out-of-stock');

        const price = el('td', 'price', priceText(row, group.key, compareVat));
        if (row.converted) price.title = row.price.text;

        tr.append(
          el('td', 'store', storeNames.get(row.storeId) ?? row.storeId),
          el('td', 'title', row.title),
          price,
          el('td', 'availability', availabilityText(row)),
        );
        tbody.append(tr);
      }
    }
    table.append(thead, tbody);
    container.append(table);
  }

  if (arranged.hiddenCount > 0) {
    const note = el('p', 'hidden-note', `Ukryto ${arranged.hiddenCount} niepasujących wyników — `);
    note.append(el('button', 'show-hidden', 'pokaż'));
    container.append(note);
  }
}

export function renderStatusBar(
  container: HTMLElement,
  stores: { id: string; name: string }[],
  statuses: Map<string, StoreStatus>,
): void {
  container.replaceChildren(
    ...stores.map((store) => {
      const status = statuses.get(store.id);
      const chip = el('button', 'store');
      chip.type = 'button';
      chip.dataset['storeId'] = store.id;
      chip.dataset['status'] = status?.kind ?? 'idle';
      chip.append(el('span', 'store-name', store.name));
      if (status) chip.append(' ', el('span', 'store-status', statusLabel(status)));
      return chip;
    }),
  );
}
