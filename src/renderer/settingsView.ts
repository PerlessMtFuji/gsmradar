import type { StoreInfo, UpdateState } from '../shared/api';
import { sanitizeSettings, selectedStores } from '../shared/settings';
import { convertVat } from '../shared/price';
import type { ShippingInfo, ShippingOverride } from '../shared/shipping';
import type { Lexicon, Settings } from '../shared/types';
import { updateText } from './bannerView';
import { renderLexicon } from './lexiconView';

function fieldset(legend: string): HTMLFieldSetElement {
  const set = document.createElement('fieldset');
  const title = document.createElement('legend');
  title.textContent = legend;
  set.append(title);
  return set;
}

function labelled(input: HTMLInputElement, text: string, before = false): HTMLLabelElement {
  const label = document.createElement('label');
  if (before) label.append(`${text} `, input);
  else label.append(input, ` ${text}`);
  return label;
}

function input(type: string, attrs: Partial<HTMLInputElement>): HTMLInputElement {
  const node = document.createElement('input');
  node.type = type;
  Object.assign(node, attrs);
  return node;
}

function button(className: string, text: string, storeId?: string): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.textContent = text;
  if (storeId !== undefined) node.dataset['storeId'] = storeId;
  return node;
}

/** One store's entry: its checkbox and log out; a store with a recipe also re-teach, and a store the user added the marker and remove. */
function storeEntry(store: StoreInfo, checked: boolean): HTMLElement {
  const label = labelled(input('checkbox', { name: 'store', value: store.id, checked }), store.name);
  const logOut = button('log-out', 'Wyloguj', store.id);
  logOut.setAttribute('aria-label', `Wyloguj: ${store.name}`);
  // The buttons stay outside the label, so clicking them never toggles the checkbox.
  const entry = document.createElement('span');
  entry.className = 'store-entry';
  entry.append(label, logOut);
  if (store.supported || store.userAdded) entry.append(button('reteach-store', 'Naucz od nowa', store.id));
  if (store.userAdded) {
    const marker = document.createElement('span');
    marker.className = 'own-store';
    marker.textContent = 'własna';
    label.append(' ', marker);
    entry.append(button('remove-store', 'Usuń', store.id));
  }
  return entry;
}

type ListName = 'stores' | 'shipping';

/** How many entries a folded list shows; a list only a little longer is not worth folding. */
const FOLDED = 6;
const FOLD_FROM = FOLDED + 2;

function applyFold(set: HTMLElement, open: boolean): void {
  set.dataset['open'] = String(open);
  const entries = [...set.querySelectorAll<HTMLElement>(':scope > [data-entry]')];
  entries.forEach((entry, i) => (entry.hidden = !open && i >= FOLDED));
  const more = set.querySelector<HTMLButtonElement>(':scope > .list-more');
  if (!more) return;
  more.textContent = open ? 'Zwiń listę' : `Pokaż wszystkie (${entries.length})`;
  more.setAttribute('aria-expanded', String(open));
}

/** Adds the entries to the sheet, folded behind a button when there are many. Folded ones stay in the form, so saving reads them too. */
function addList(set: HTMLElement, name: ListName, entries: HTMLElement[], open: boolean): void {
  set.dataset['list'] = name;
  for (const entry of entries) entry.dataset['entry'] = '';
  set.append(...entries);
  if (entries.length < FOLD_FROM) return;
  set.append(button('list-more', ''));
  applyFold(set, open);
}

/** The "Pokaż wszystkie" / "Zwiń listę" button of a long list was pressed. */
export function toggleList(more: HTMLButtonElement): void {
  const set = more.closest<HTMLElement>('[data-list]');
  if (!set) return;
  applyFold(set, set.dataset['open'] !== 'true');
  // Folding takes away everything above the button; bring it back into view.
  more.scrollIntoView?.({ block: 'nearest' });
}

export function openList(container: HTMLElement, name: ListName): void {
  const set = container.querySelector<HTMLElement>(`[data-list=${name}]`);
  if (set?.querySelector(':scope > .list-more')) applyFold(set, true);
}

const decimal = (n: number): string => String(n).replace('.', ',');

/** One number as typed; a comma counts as the decimal point. Null for empty or anything that is not a number. */
function parseAmount(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

const today = (): string => {
  const d = new Date();
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

function shipField(name: string, storeId: string, label: string, value: string, placeholder: string): HTMLLabelElement {
  const field = input('text', { name, value, placeholder, inputMode: 'decimal' });
  field.dataset['shipStore'] = storeId;
  return labelled(field, label, true);
}

/** A known amount as the user enters it: brutto, in the store's currency (VAT converted as in the badge). */
const gross = (n: number, known: ShippingInfo): number => convertVat(n, known.vat, 'brutto');

/** The user's shipping entry for every given store; the placeholders show what the program itself knows. */
function shippingFieldset(stores: StoreInfo[], settings: Settings, open: boolean): HTMLFieldSetElement {
  const set = fieldset('Wysyłka (brutto, w walucie hurtowni)');
  const rows = stores.map((store) => {
    const own = settings.shippingOverrides[store.id];
    const known = store.shipping;
    const row = document.createElement('div');
    row.className = 'ship-entry';
    row.append(
      `${store.name}: `,
      shipField('shipFreeFrom', store.id, 'Darmowa wysyłka od', own?.freeFrom != null ? decimal(own.freeFrom) : '', known?.freeFrom !== undefined ? decimal(gross(known.freeFrom, known)) : ''),
      ' ',
      shipField('shipCost', store.id, 'Koszt wysyłki', own ? decimal(own.cost) : '', known ? decimal(gross(Math.min(...known.methods.map((m) => m.cost)), known)) : ''),
    );
    return row;
  });
  addList(set, 'shipping', rows, open);
  return set;
}

/** The user's entries as typed in the panel; an unchanged entry keeps its original date. */
function readShipping(container: HTMLElement, base: Settings['shippingOverrides']): Settings['shippingOverrides'] {
  const out: Record<string, ShippingOverride> = { ...base };
  const costs = container.querySelectorAll<HTMLInputElement>('input[name=shipCost]');
  for (const costField of costs) {
    const id = costField.dataset['shipStore'] ?? '';
    const free = [...container.querySelectorAll<HTMLInputElement>('input[name=shipFreeFrom]')].find((f) => f.dataset['shipStore'] === id);
    const freeFrom = parseAmount(free?.value ?? '');
    // A threshold typed beside an empty cost keeps the cost the program shows (the placeholder), if it shows one.
    const typedCost = costField.value.trim() === '' && freeFrom ? costField.placeholder : costField.value;
    const cost = parseAmount(typedCost);
    if (cost === null) {
      delete out[id];
      continue;
    }
    const old = base[id];
    const same = old !== undefined && old.cost === cost && old.freeFrom === (freeFrom === 0 ? null : freeFrom);
    out[id] = same ? old : { freeFrom: freeFrom === 0 ? null : freeFrom, cost, setAt: today() };
  }
  return out;
}

/** What the panel says about the program itself; `diagnostics` = its diagnostic files, absent until they are counted. */
export interface ProgramInfo {
  version: string;
  update: UpdateState;
  diagnostics?: number;
}

const diagnosticsText = (n: number | undefined): string => `Zapisy diagnostyczne: ${n ?? '…'}`;

/** The program itself: its version, its updates, where to report a mistake, its diagnostic files and the counter it reports to. */
function programFieldset(app: ProgramInfo, settings: Settings): HTMLFieldSetElement {
  const set = fieldset('Program');
  const row = document.createElement('div');
  row.className = 'app-entry';
  const version = document.createElement('span');
  version.textContent = `Wersja ${app.version}`;
  const line = document.createElement('span');
  line.className = 'update-line';
  line.setAttribute('role', 'status');
  line.textContent = updateText(app.update);
  row.append(version, button('check-updates', 'Sprawdź aktualizacje'), line);
  const files = document.createElement('div');
  files.className = 'app-entry';
  const saved = document.createElement('span');
  saved.className = 'diagnostics-line';
  saved.setAttribute('role', 'status');
  saved.textContent = diagnosticsText(app.diagnostics);
  files.append(saved, button('clear-diagnostics', 'Usuń zapisy'));
  const bug = document.createElement('div');
  bug.className = 'app-entry';
  const said = document.createElement('span');
  said.textContent = 'Coś nie działa?';
  bug.append(said, button('report-bug', 'Zgłoś błąd'));
  const count = input('checkbox', { name: 'countUse', checked: settings.countUse });
  set.append(row, bug, files, labelled(count, 'Wysyłaj anonimową informację, że program jest używany'));
  return set;
}

/** Says anew where the update stands; the rest of the panel, half-typed fields included, stays as it is. */
export function renderUpdateLine(container: HTMLElement, s: UpdateState): void {
  const line = container.querySelector('.update-line');
  if (line) line.textContent = updateText(s);
}

/** The same for the number of diagnostic files. */
export function renderDiagnosticsLine(container: HTMLElement, n: number): void {
  const line = container.querySelector('.diagnostics-line');
  if (line) line.textContent = diagnosticsText(n);
}

/** The whole panel; with a lexicon, its synonym editor at the end. A list the user unfolded stays so when the panel is drawn again. */
export function renderSettings(
  container: HTMLElement,
  stores: StoreInfo[],
  settings: Settings,
  lexicon?: Lexicon,
  app?: ProgramInfo,
): void {
  const isOpen = (name: ListName): boolean => container.querySelector<HTMLElement>(`[data-list=${name}]`)?.dataset['open'] === 'true';
  // Nothing is ticked for the user: a store is searched only once they tick it here.
  const selected = selectedStores(stores, settings);
  const storeSet = fieldset('Hurtownie do przeszukiwania');
  const count = document.createElement('p');
  count.className = 'store-count';
  count.textContent = `wybrano ${selected.length} z ${stores.length}`;
  // One click ticks every store, or, when all are ticked already, none.
  const all = stores.length > 0 && selected.length === stores.length;
  const head = document.createElement('div');
  head.className = 'store-head';
  head.append(count);
  storeSet.append(head);
  if (stores.length > 0) {
    head.append(button('toggle-all-stores', all ? 'Odznacz wszystkie' : 'Zaznacz wszystkie'), button('log-out-all', 'Wyloguj ze wszystkich'));
    const note = document.createElement('p');
    note.className = 'store-note';
    note.textContent = 'Odznaczenie hurtowni nie wylogowuje z niej.';
    storeSet.append(note);
  }
  addList(storeSet, 'stores', stores.map((store) => storeEntry(store, selected.includes(store))), isOpen('stores'));
  storeSet.append(button('add-store', 'Dodaj hurtownię'));

  const vatSet = fieldset('Porównuj ceny');
  for (const mode of ['netto', 'brutto'] as const) {
    vatSet.append(labelled(input('radio', { name: 'compareVat', value: mode, checked: settings.compareVat === mode }), mode));
  }

  const otherSet = fieldset('Pozostałe');
  const timeout = input('number', { name: 'timeout', min: '5', max: '60', value: String(Math.round(settings.timeoutMs / 1000)) });
  const inBrowser = input('checkbox', { name: 'openOffersInBrowser', checked: settings.openOffersInBrowser });
  const raw = input('checkbox', { name: 'rawResults', checked: settings.rawResults });
  otherSet.append(labelled(raw, 'Nie filtruj wyników — pokazuj wszystko, co zwróci hurtownia'));
  otherSet.append(labelled(inBrowser, 'Otwieraj oferty w mojej przeglądarce'), labelled(timeout, 'Limit czasu na hurtownię (s):', true));

  // Shipping is asked only for the selected stores; entries typed for the others stay saved.
  container.replaceChildren(
    button('close-settings', 'Wróć do wyników'),
    storeSet,
    ...(selected.length > 0 ? [shippingFieldset(selected, settings, isOpen('shipping'))] : []),
    vatSet,
    otherSet,
    ...(app ? [programFieldset(app, settings)] : []),
    ...(lexicon ? renderLexicon(lexicon, settings) : []),
  );
}

/** Reads the panel back into valid settings (fields the panel does not show come from `base`); out-of-range or empty values fall to the nearest valid one. */
export function readSettings(container: HTMLElement, base: Settings): Settings {
  const stores = [...container.querySelectorAll<HTMLInputElement>('input[name=store]')];
  const seconds = Number.parseFloat(container.querySelector<HTMLInputElement>('input[name=timeout]')?.value ?? '');
  const ticked = (name: 'rawResults' | 'useSynonyms' | 'useVariants' | 'countUse'): boolean =>
    container.querySelector<HTMLInputElement>(`input[name=${name}]`)?.checked ?? base[name];
  return sanitizeSettings({
    ...base,
    rawResults: ticked('rawResults'),
    useSynonyms: ticked('useSynonyms'),
    useVariants: ticked('useVariants'),
    countUse: ticked('countUse'),
    enabledStores: stores.filter((s) => s.checked).map((s) => s.value),
    timeoutMs: Number.isFinite(seconds) ? seconds * 1000 : undefined,
    compareVat: container.querySelector<HTMLInputElement>('input[name=compareVat]:checked')?.value,
    shippingOverrides: readShipping(container, base.shippingOverrides),
    openOffersInBrowser: container.querySelector<HTMLInputElement>('input[name=openOffersInBrowser]')?.checked,
  });
}
