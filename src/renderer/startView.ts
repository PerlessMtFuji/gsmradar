import type { StoreInfo } from '../shared/api';
import { el, ownStoreMarker } from './view';

// Onboarding views: drawing only. No IPC, no state, no listeners — app.ts wires them through the class names and data attributes.

const LEAD = 'Program przeszuka tylko te, które zaznaczysz. Na początek nie musisz się nigdzie logować.';
const LEAD_ASK = 'Zaznacz co najmniej jedną hurtownię.';

const CURRENCY_NOTES: Record<string, string> = { EUR: 'ceny w euro', USD: 'ceny w dolarach', GBP: 'ceny w funtach' };

/** The one note under a store's name, only for exceptions; needing a login comes before the currency. */
export function storeNote(store: StoreInfo): string | null {
  if (store.pricesNeedLogin) return 'ceny tylko po zalogowaniu';
  return CURRENCY_NOTES[store.currency] ?? null;
}

function button(className: string, text: string): HTMLButtonElement {
  const node = el('button', className, text);
  node.type = 'button';
  return node;
}

function storeItem(store: StoreInfo): HTMLElement {
  const label = el('label', 'start-store');
  const box = el('input');
  box.type = 'checkbox';
  box.name = 'start-store';
  box.value = store.id;
  label.append(box, ' ', el('span', 'start-name', store.name));
  if (store.userAdded && !store.supported) label.append(' ', ownStoreMarker());
  const note = storeNote(store);
  // The space keeps the accessible name readable: "GSMOK ceny w euro".
  if (note) label.append(' ', el('small', 'start-note', note));
  return label;
}

/** Everything the sheet shows about the stores; when it differs, the sheet is built again. */
const listKey = (stores: StoreInfo[]): string =>
  JSON.stringify(stores.map((s) => [s.id, s.name, storeNote(s), s.userAdded && !s.supported]));

const drawnList = new WeakMap<HTMLElement, string>();

const FOOTER_BUTTONS = ['start-add', 'start-all', 'start-done'];

function buildPicker(stores: StoreInfo[]): HTMLElement {
  const section = el('section', 'start-picker');
  const heading = el('h2', undefined, 'Wybierz swoje hurtownie');
  heading.id = 'start-picker-title';
  const list = el('div', 'start-stores');
  list.setAttribute('role', 'group');
  list.setAttribute('aria-labelledby', heading.id);
  list.append(...stores.map(storeItem));
  const footer = el('div', 'start-footer');
  const add = button('start-add', 'Nie ma Twojej? Dodaj hurtownię');
  footer.append(el('span', 'store-count'), add, button('start-all', ''), button('start-done', 'Gotowe'));
  const lead = el('p', 'start-lead');
  lead.setAttribute('role', 'status');
  section.append(heading, lead, list, footer);
  return section;
}

/** Where focus is inside the container, so a rebuilt sheet can give it back: a store's checkbox or a footer button. */
function focusTarget(container: HTMLElement): { store?: string; button?: string } | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !container.contains(active)) return null;
  if (active instanceof HTMLInputElement && active.name === 'start-store') return { store: active.value };
  const cls = FOOTER_BUTTONS.find((c) => active.classList.contains(c));
  return cls ? { button: cls } : null;
}

function restoreFocus(container: HTMLElement, target: { store?: string; button?: string }): void {
  const inputs = [...container.querySelectorAll<HTMLInputElement>('input[name=start-store]')];
  const found = target.store !== undefined ? inputs.find((i) => i.value === target.store) : container.querySelector<HTMLElement>(`.${target.button}`);
  found?.focus();
}

/** The sheet for choosing stores. Nothing is ticked but what `selected` says; drawn again, it keeps its elements (and focus) unless the stores changed. */
export function renderPicker(container: HTMLElement, stores: StoreInfo[], selected: ReadonlySet<string>, asking: boolean): void {
  const sorted = [...stores].sort((a, b) => a.name.localeCompare(b.name, 'pl'));
  const key = listKey(sorted);
  let section = container.querySelector<HTMLElement>(':scope > .start-picker');
  if (!section || drawnList.get(container) !== key) {
    const target = focusTarget(container);
    section = buildPicker(sorted);
    container.replaceChildren(section);
    drawnList.set(container, key);
    update(section, sorted, selected, asking);
    if (target) restoreFocus(container, target);
    return;
  }
  update(section, sorted, selected, asking);
}

function update(section: HTMLElement, stores: StoreInfo[], selected: ReadonlySet<string>, asking: boolean): void {
  let count = 0;
  for (const input of section.querySelectorAll<HTMLInputElement>('input[name=start-store]')) {
    input.checked = selected.has(input.value);
    if (input.checked) count += 1;
  }
  const lead = section.querySelector<HTMLElement>('.start-lead') as HTMLElement;
  const sentence = asking ? LEAD_ASK : LEAD;
  // A live region: written again, the same sentence would be read out again.
  if (lead.textContent !== sentence) lead.textContent = sentence;
  lead.classList.toggle('start-ask', asking);
  (section.querySelector('.store-count') as HTMLElement).textContent = `wybrano ${count} z ${stores.length}`;
  (section.querySelector('.start-all') as HTMLElement).textContent = count === stores.length && count > 0 ? 'Odznacz wszystkie' : 'Zaznacz wszystkie';
  (section.querySelector('.start-done') as HTMLButtonElement).disabled = count === 0;
}

const EXAMPLES = ['lcd iphone 13', 'bateria samsung a52'];

/** The hint before the first search: two real queries that search for real. */
export function firstSearchHint(): HTMLElement {
  const hint = el('p', 'start-hint', 'Wpisz u góry część i model albo sprawdź na przykładzie: ');
  EXAMPLES.forEach((query, i) => {
    const example = button('start-example', query);
    example.dataset['query'] = query;
    hint.append(...(i ? [' ', example] : [example]));
  });
  return hint;
}

export interface LoginRow {
  id: string;
  name: string;
  /** The store shows no prices without an account. */
  pricesNeedLogin: boolean;
  /** The user already clicked "Zaloguj" for it. */
  opened: boolean;
}

/** `index` is the row's place on the card: it makes the ids of the notes, which a store's id might not be fit for. */
function loginRow(row: LoginRow, index: number): HTMLElement {
  const item = el('div', 'start-login');
  item.dataset['storeId'] = row.id;
  const open = button('start-login-open', 'Zaloguj');
  open.dataset['storeId'] = row.id;
  open.setAttribute('aria-label', `Zaloguj: ${row.name}`);
  item.append(el('span', 'start-name', row.name));
  const texts = [
    ...(row.pricesNeedLogin ? ['bez konta nie pokazuje cen'] : []),
    ...(row.opened ? ['zaloguj się w jej oknie, potem wyszukaj jeszcze raz'] : []),
  ];
  const notes = texts.map((text, i) => {
    const note = el('small', 'start-note', text);
    note.id = `start-login-note-${index}-${i}`;
    return note;
  });
  for (const note of notes) item.append(' ', note);
  if (notes.length) open.setAttribute('aria-describedby', notes.map((n) => n.id).join(' '));
  item.append(open);
  return item;
}

const drawnCard = new WeakMap<HTMLElement, string>();

/**
 * The "Zobacz swoje ceny" card; hidden when it has neither rows nor stores whose login is unknown. Drawn again only
 * when something on it changes, so a store update does not take a button away from under the mouse.
 */
export function renderLoginCard(card: HTMLElement, rows: LoginRow[], anyUnchecked: boolean): void {
  const key = JSON.stringify([rows.map((r) => [r.id, r.name, r.pricesNeedLogin, r.opened]), anyUnchecked]);
  if (drawnCard.get(card) === key) return;
  drawnCard.set(card, key);
  if (!rows.length && !anyUnchecked) {
    card.hidden = true;
    card.replaceChildren();
    return;
  }
  card.hidden = false;
  const parts: HTMLElement[] = [el('h2', undefined, 'Zobacz swoje ceny')];
  if (rows.length) {
    parts.push(el('p', 'start-guest', 'Na razie widzisz ceny dla gościa. Masz konto? Zaloguj się raz, program to zapamięta. Hasła nie widzi.'));
    parts.push(...rows.map(loginRow));
  }
  if (anyUnchecked) {
    const which = rows.length ? 'pozostałych' : 'Twoich';
    parts.push(el('p', 'start-unchecked', `W ${which} hurtowniach program nie umie sprawdzić logowania. Masz tam konto? Kliknij „otwórz” na liście niżej.`));
  }
  parts.push(button('start-hide', rows.length ? 'Nie teraz' : 'Schowaj'));
  card.replaceChildren(...parts);
}
