import type { Arranged, ResultSection, Row } from '../shared/arrange';
import { shippingBadge, type ShippingInfo } from '../shared/shipping';
import { STOCK_LABELS, stockLevel } from '../shared/stock';
import type { Quality } from '../shared/types';

// Shop data is only ever written through textContent / dataset — never as markup.

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export const money = (amount: number, currency: string): string =>
  new Intl.NumberFormat('pl-PL', { style: 'currency', currency }).format(amount).replace(/\u00a0/g, ' ');

/** The amount and, apart from it, the note saying what kind of amount it is (netto, brutto, unknown). */
function priceParts(row: Row, groupKey: string, compareVat: 'netto' | 'brutto'): { amount: string; note: string } {
  if (row.displayAmount === null) return { amount: row.price.text || '—', note: '' };
  const amount = money(row.displayAmount, row.price.currency);
  if (groupKey === 'pln') return { amount: `${row.converted ? '≈ ' : ''}${amount}`, note: compareVat };
  if (groupKey === 'vat-unknown') return { amount, note: 'netto/brutto?' };
  return { amount, note: row.price.vatMode === 'nieznane' ? '' : row.price.vatMode };
}

/** The quiet marker of a store the user added themselves. */
export const ownStoreMarker = (): HTMLSpanElement => el('span', 'own-store', 'własna');

const SVG = 'http://www.w3.org/2000/svg';

/** The star of a favourite store, drawn in the colour of the text around it; whether it is filled is up to the stylesheet. */
export function star(): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'star');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG, 'path');
  path.setAttribute('d', 'M12 2.6l2.9 6.2 6.8.8-5 4.6 1.3 6.7-6-3.3-6 3.3 1.3-6.7-5-4.6 6.8-.8z');
  svg.append(path);
  return svg;
}

/** Availability as one of five levels (plus the count, when the shop gives it); the shop's own wording goes to the tooltip. */
function availability(row: Row): HTMLSpanElement {
  const { level, count, wait } = stockLevel(row.inStock, row.availabilityText);
  const node = el('span', `stock stock-${level}`, (wait ?? STOCK_LABELS[level]) + (count === null ? '' : ` · ${count} szt.`));
  if (row.availabilityText) node.title = row.availabilityText;
  return node;
}

export const SECTION_TITLES: Record<Quality, string> = {
  oryginal: 'Oryginały',
  zamiennik: 'Zamienniki',
  uzywany: 'Używane',
};

/** The short tag every offer row carries, so the quality shows even when the section heading is scrolled away. */
export const QUALITY_TAGS: Record<Quality, string> = { oryginal: 'ORG', zamiennik: 'ZAM', uzywany: 'UŻY' };
const QUALITY_NAMES: Record<Quality, string> = { oryginal: 'Oryginał', zamiennik: 'Zamiennik', uzywany: 'Używana' };

const pluralRules = new Intl.PluralRules('pl');

export function offersText(count: number): string {
  const form = pluralRules.select(count);
  return `${count} ${form === 'one' ? 'oferta' : form === 'few' ? 'oferty' : 'ofert'}`;
}

/** Open unless collapsed by default (uzywany — only while oryginal or zamiennik has offers) or by the user. */
export function sectionOpen(quality: Quality, sections: ResultSection[], toggled: ReadonlyMap<Quality, boolean>): boolean {
  const chosen = toggled.get(quality);
  if (chosen !== undefined) return chosen;
  if (quality !== 'uzywany') return true;
  return !sections.some((s) => s.quality === 'oryginal' || s.quality === 'zamiennik');
}

/** How each offer row was drawn, so the next drawing can tell an unchanged offer and keep its row. */
const drawnAs = new WeakMap<HTMLElement, string>();

const rowKey = (storeId: string | undefined, url: string | undefined): string => `${storeId ?? ''} ${url ?? ''}`;

/** The offer rows now in the container, by offer; fading copies (table.ghost) are not offers. */
function rowsInPlace(container: HTMLElement): Map<string, HTMLTableRowElement[]> {
  const rows = new Map<string, HTMLTableRowElement[]>();
  for (const tr of container.querySelectorAll<HTMLTableRowElement>('table.sheet:not(.ghost) tr.result')) {
    const key = rowKey(tr.dataset['storeId'], tr.dataset['url']);
    const same = rows.get(key);
    if (same) same.push(tr);
    else rows.set(key, [tr]);
  }
  return rows;
}

function renderRow(
  row: Row,
  group: ResultSection['groups'][number],
  section: ResultSection,
  storeNames: Map<string, string>,
  compareVat: 'netto' | 'brutto',
  ownStores: ReadonlySet<string>,
  shippingByStore: ReadonlyMap<string, ShippingInfo | null>,
  favorites: ReadonlySet<string>,
): HTMLTableRowElement {
  const tr = el('tr', 'result');
  tr.dataset['storeId'] = row.storeId;
  tr.dataset['url'] = row.url;
  if (row.inStock === false) tr.classList.add('out-of-stock');
  // The offer the heading's "od …" price comes from; ties all carry the mark.
  if (section.from !== null && group.key === 'pln' && row.inStock !== false && row.displayAmount === section.from) {
    tr.classList.add('cheapest');
  }

  const tag = el('span', 'qtag', QUALITY_TAGS[section.quality]);
  tag.dataset['quality'] = section.quality;
  tag.title = QUALITY_NAMES[section.quality];
  const quality = el('td', 'q');
  quality.append(tag);
  // The bar stands at this cell's edge, so this is where the pointer asks about it.
  if (tr.classList.contains('cheapest')) {
    quality.title = 'Najtańsza w sekcji';
    tag.title += ' · najtańsza w sekcji';
  }

  // <span class="amount">489,00 zł <span class="vat">brutto</span></span>; shop text shown in place of an amount is "unread".
  const parts = priceParts(row, group.key, compareVat);
  const amount = el('span', row.displayAmount === null ? 'amount unread' : 'amount', parts.amount);
  if (parts.note) amount.append(' ', el('span', 'vat', parts.note));
  const price = el('td', 'price');
  price.append(amount);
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
    img.width = 48;
    img.height = 48;
    img.alt = '';
    thumb.append(img);
  } else {
    thumb.classList.add('thumb-missing');
  }

  const store = el('td', 'store');
  const name = el('span', 'store-name', storeNames.get(row.storeId) ?? row.storeId);
  if (favorites.has(row.storeId)) {
    tr.classList.add('favorite');
    name.prepend(star());
    name.title = 'Ulubiona hurtownia';
  }
  store.append(name);
  if (ownStores.has(row.storeId)) store.append(' ', ownStoreMarker());

  // The title is the row's keyboard handle: a real button, so Enter and Space open the offer like a click on the row.
  const offer = el('button', 'offer', row.title);
  offer.type = 'button';
  const title = el('td', 'title');
  title.append(offer);

  const stock = el('td', 'availability');
  stock.append(availability(row));

  tr.append(quality, thumb, title, store, stock, price);
  return tr;
}

function renderTable(
  section: ResultSection,
  storeNames: Map<string, string>,
  compareVat: 'netto' | 'brutto',
  ownStores: ReadonlySet<string>,
  shippingByStore: ReadonlyMap<string, ShippingInfo | null>,
  inPlace: Map<string, HTMLTableRowElement[]>,
  favorites: ReadonlySet<string>,
): HTMLTableElement {
  const table = el('table', 'sheet');
  const head = el('tr');
  for (const title of ['', '', 'Nazwa', 'Hurtownia', 'Dostępność', 'Cena']) head.append(el('th', undefined, title));
  const thead = el('thead', 'vh');
  thead.append(head);
  const tbody = el('tbody');

  for (const group of section.groups) {
    if (group.label) {
      const heading = el('tr', 'group-heading');
      const cell = el('td', undefined, group.label);
      cell.colSpan = 6;
      heading.append(cell);
      tbody.append(heading);
    }
    for (const row of group.rows) {
      const fresh = renderRow(row, group, section, storeNames, compareVat, ownStores, shippingByStore, favorites);
      const drawn = fresh.outerHTML;
      // The same offer drawn the same way keeps its row: its picture stays loaded and it can move instead of blinking.
      const candidates = inPlace.get(rowKey(row.storeId, row.url));
      const at = candidates?.findIndex((tr) => drawnAs.get(tr) === drawn) ?? -1;
      const tr = at >= 0 ? (candidates as HTMLTableRowElement[]).splice(at, 1)[0]! : fresh;
      drawnAs.set(tr, drawn);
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
  /** Ids of the user's favourite stores; their offers stand out, in the place the sort order gives them. */
  favorites: ReadonlySet<string> = new Set(),
): void {
  const inPlace = rowsInPlace(container);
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
    if (section.from !== null) {
      const from = el('span', 'sec-from', 'od ');
      from.append(el('strong', undefined, money(section.from, 'PLN')));
      head.append(from);
    }
    sec.append(head);

    if (open) sec.append(renderTable(section, storeNames, compareVat, ownStores, shippingByStore, inPlace, favorites));
    container.append(sec);
  }

  if (arranged.hidden.notMatching > 0) {
    const note = el('p', 'hidden-note', `Ukryto ${arranged.hidden.notMatching} niepasujących wyników — `);
    note.append(el('button', 'show-hidden', 'pokaż'));
    container.append(note);
  }

  if (arranged.hidden.unavailable > 0) {
    const note = el('p', 'unavailable-note', `Ukryto ${arranged.hidden.unavailable} niedostępnych — `);
    note.append(el('button', 'show-unavailable', 'pokaż'));
    container.append(note);
  }

  if (arranged.hidden.filtered > 0) {
    const note = el('p', 'filtered-note', `Filtry ukrywają ${arranged.hidden.filtered} — `);
    note.append(el('button', 'clear-filters', 'wyczyść filtry'));
    container.append(note);
  }
}
