import { statusLabel } from '../core/runner';
import type { Arranged, ResultSection, Row } from '../shared/arrange';
import { shippingBadge, type ShippingInfo } from '../shared/shipping';
import type { Quality, StoreStatus } from '../shared/types';

// Shop data is only ever written through textContent / dataset — never as markup.

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export const money = (amount: number, currency: string): string =>
  new Intl.NumberFormat('pl-PL', { style: 'currency', currency }).format(amount).replace(/\u00a0/g, ' ');

function priceText(row: Row, groupKey: string, compareVat: 'netto' | 'brutto'): string {
  if (row.displayAmount === null) return row.price.text || '—';
  const amount = money(row.displayAmount, row.price.currency);
  if (groupKey === 'pln') return `${row.converted ? '≈ ' : ''}${amount} ${compareVat}`;
  if (groupKey === 'vat-unknown') return `${amount} netto/brutto?`;
  return row.price.vatMode === 'nieznane' ? amount : `${amount} ${row.price.vatMode}`;
}

/** The quiet marker of a store the user added themselves. */
const ownStoreMarker = (): HTMLSpanElement => el('span', 'own-store', 'własna');

function availabilityText(row: Row): string {
  if (row.availabilityText) return row.availabilityText;
  return row.inStock === true ? 'jest' : row.inStock === false ? 'brak' : '—';
}

export const SECTION_TITLES: Record<Quality, string> = {
  oryginal: 'Oryginały',
  zamiennik: 'Zamienniki',
  uzywany: 'Używane',
  nieznana: 'Jakość nierozpoznana z tytułu',
};

const pluralRules = new Intl.PluralRules('pl');

function offersText(count: number): string {
  const form = pluralRules.select(count);
  return `${count} ${form === 'one' ? 'oferta' : form === 'few' ? 'oferty' : 'ofert'}`;
}

/** Open unless collapsed by default (uzywany, nieznana — only while oryginal or zamiennik has offers) or by the user. */
export function sectionOpen(quality: Quality, sections: ResultSection[], toggled: ReadonlyMap<Quality, boolean>): boolean {
  const chosen = toggled.get(quality);
  if (chosen !== undefined) return chosen;
  if (quality !== 'uzywany' && quality !== 'nieznana') return true;
  return !sections.some((s) => s.quality === 'oryginal' || s.quality === 'zamiennik');
}

function renderTable(
  section: ResultSection,
  storeNames: Map<string, string>,
  compareVat: 'netto' | 'brutto',
  ownStores: ReadonlySet<string>,
  shippingByStore: ReadonlyMap<string, ShippingInfo | null>,
): HTMLTableElement {
  const table = el('table', 'sheet');
  const head = el('tr');
  for (const title of ['', 'Nazwa', 'Hurtownia', 'Dostępność', 'Cena']) head.append(el('th', undefined, title));
  const thead = el('thead', 'vh');
  thead.append(head);
  const tbody = el('tbody');

  for (const group of section.groups) {
    if (group.label) {
      const heading = el('tr', 'group-heading');
      const cell = el('td', undefined, group.label);
      cell.colSpan = 5;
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
      const ship = shippingBadge(row.price, shippingByStore.get(row.storeId) ?? null, compareVat);
      if (ship) {
        const badge = el('span', `ship ship-${ship.kind}`, ship.text);
        badge.title = ship.tooltip;
        price.append(el('br'), badge);
      }

      const thumb = el('td', 'thumb');
      if (row.imageUrl) {
        const img = el('img');
        img.dataset['thumb'] = row.imageUrl;
        img.width = 56;
        img.height = 56;
        img.alt = '';
        thumb.append(img);
      } else {
        thumb.classList.add('thumb-missing');
      }

      const store = el('td', 'store', storeNames.get(row.storeId) ?? row.storeId);
      if (ownStores.has(row.storeId)) store.append(' ', ownStoreMarker());

      tr.append(thumb, el('td', 'title', row.title), store, el('td', 'availability', availabilityText(row)), price);
      tbody.append(tr);
    }
  }
  table.append(thead, tbody);
  return table;
}

export function renderResults(
  container: HTMLElement,
  arranged: Arranged,
  storeNames: Map<string, string>,
  compareVat: 'netto' | 'brutto',
  /** Ids of the stores the user added; their rows carry the "własna" marker. */
  ownStores: ReadonlySet<string> = new Set(),
  /** Shipping per store, already with the user's entry applied; a store missing or null gets no badge. */
  shippingByStore: ReadonlyMap<string, ShippingInfo | null> = new Map(),
  /** The user's own open/closed choice per section for this search. */
  toggled: ReadonlyMap<Quality, boolean> = new Map(),
): void {
  container.replaceChildren();

  for (const section of arranged.sections) {
    const open = sectionOpen(section.quality, arranged.sections, toggled);
    const sec = el('section', 'sec');
    sec.dataset['quality'] = section.quality;
    sec.dataset['open'] = String(open);

    const head = el('button', 'sec-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', String(open));
    head.append(
      el('span', 'sec-name', SECTION_TITLES[section.quality]),
      el('span', 'sec-count', offersText(section.count) + (open ? '' : ' · zwinięte')),
    );
    if (section.from !== null) head.append(el('span', 'sec-from', `od ${money(section.from, 'PLN')}`));
    sec.append(head);

    if (open) sec.append(renderTable(section, storeNames, compareVat, ownStores, shippingByStore));
    container.append(sec);
  }

  if (arranged.hidden.notMatching > 0) {
    const note = el('p', 'hidden-note', `Ukryto ${arranged.hidden.notMatching} niepasujących wyników — `);
    note.append(el('button', 'show-hidden', 'pokaż'));
    container.append(note);
  }

  if (arranged.hidden.filtered > 0) {
    const note = el('p', 'filtered-note', `Filtry ukrywają ${arranged.hidden.filtered} — `);
    note.append(el('button', 'clear-filters', 'wyczyść filtry'));
    container.append(note);
  }
}

export function renderStatusBar(
  container: HTMLElement,
  stores: { id: string; name: string; userAdded?: boolean; supported?: boolean }[],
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
      if (store.userAdded) chip.append(' ', ownStoreMarker());
      if (status) chip.append(' ', el('span', 'store-status', statusLabel(status, { supported: store.supported === true })));
      return chip;
    }),
  );
}
