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

/** The parts of the panel, one shown at a time. All of them stay in the form, so saving reads the hidden ones too. */
export type TabName = 'stores' | 'results' | 'lexicon' | 'program';

const TAB_LABELS: Record<TabName, string> = {
  stores: 'Hurtownie i wysyłka',
  results: 'Ceny i wyniki',
  lexicon: 'Synonimy',
  program: 'Program',
};

/** Shows one part of the panel; one that is not there leaves the panel as it is. */
export function showTab(container: HTMLElement, name: TabName): void {
  const parts = [...container.querySelectorAll<HTMLElement>(':scope > .settings-part')];
  if (!parts.some((p) => p.dataset['part'] === name)) return;
  container.dataset['tab'] = name;
  for (const part of parts) part.hidden = part.dataset['part'] !== name;
  for (const tab of container.querySelectorAll<HTMLElement>('.settings-tab')) {
    const on = tab.dataset['tab'] === name;
    tab.setAttribute('aria-selected', String(on));
    // One stop for the Tab key; the arrows move between the parts.
    tab.tabIndex = on ? 0 : -1;
  }
}

/** A part was picked by the user: shown from its top, also when the one before was scrolled. */
export function pickTab(container: HTMLElement, name: TabName): void {
  showTab(container, name);
  const bar = container.querySelector<HTMLElement>('.settings-bar');
  if (bar && container.getBoundingClientRect().top < bar.getBoundingClientRect().top) container.scrollIntoView({ block: 'start' });
}

/** The part an arrow, Home or End pressed on a tab leads to; null for any other key. */
export function tabAfterKey(tab: HTMLElement, key: string): TabName | null {
  const names = [...(tab.parentElement?.querySelectorAll<HTMLElement>('.settings-tab') ?? [])].map((t) => t.dataset['tab'] as TabName);
  const at = names.indexOf(tab.dataset['tab'] as TabName);
  const to = { ArrowRight: at + 1, ArrowLeft: at - 1 + names.length, Home: 0, End: names.length - 1 }[key];
  return to === undefined ? null : (names[to % names.length] ?? null);
}

function part(name: TabName, sheets: HTMLElement[]): HTMLElement {
  const node = document.createElement('div');
  node.className = 'settings-part';
  node.id = `settings-part-${name}`;
  node.dataset['part'] = name;
  node.setAttribute('role', 'tabpanel');
  node.setAttribute('aria-labelledby', `settings-tab-${name}`);
  node.append(...sheets);
  return node;
}

/** The row that stays in view: the way back, the parts of the panel, and that nothing needs saving. */
function bar(names: TabName[]): HTMLElement {
  const node = document.createElement('div');
  node.className = 'settings-bar';
  const tabs = document.createElement('div');
  tabs.className = 'settings-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Działy ustawień');
  for (const name of names) {
    const tab = button('settings-tab', TAB_LABELS[name]);
    tab.id = `settings-tab-${name}`;
    tab.dataset['tab'] = name;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `settings-part-${name}`);
    tabs.append(tab);
  }
  const saved = document.createElement('span');
  saved.className = 'settings-saved';
  saved.textContent = 'Zmiany zapisują się same';
  node.append(button('close-settings', 'Wróć do wyników'), tabs, saved);
  return node;
}

/** The part's name already stands on its tab: the sheet keeps it for screen readers only. */
function quietFieldset(legend: string): HTMLFieldSetElement {
  const set = fieldset(legend);
  set.firstElementChild!.className = 'vh';
  return set;
}

function note(text: string, className = 'set-note'): HTMLParagraphElement {
  const node = document.createElement('p');
  node.className = className;
  node.textContent = text;
  return node;
}

/** One setting: the control in its label and, under it, a sentence on what it changes. */
function setting(control: HTMLElement, field: HTMLElement, about: string, id: string): HTMLElement {
  const row = document.createElement('div');
  row.className = 'set-row';
  const text = note(about);
  text.id = `about-${id}`;
  field.setAttribute('aria-describedby', text.id);
  row.append(control, text);
  return row;
}

/** One of the things done to a store now and then, with when to do it. */
function storeAction(action: HTMLButtonElement, about: string): HTMLElement {
  const row = document.createElement('div');
  row.className = 'store-action';
  row.append(action, note(about));
  return row;
}

/** One store's row: its checkbox, its shipping when it is searched, and behind "Więcej" what is done to it now and then. */
function storeEntry(store: StoreInfo, checked: boolean, settings: Settings, open: boolean): HTMLElement {
  const label = labelled(input('checkbox', { name: 'store', value: store.id, checked }), store.name);
  if (store.userAdded) {
    const marker = document.createElement('span');
    marker.className = 'own-store';
    marker.textContent = 'własna';
    label.append(' ', marker);
  }
  const logOut = button('log-out', 'Wyloguj', store.id);
  logOut.setAttribute('aria-label', `Wyloguj: ${store.name}`);
  const actions = document.createElement('div');
  actions.className = 'store-actions';
  actions.id = `store-actions-${store.id}`;
  actions.hidden = !open;
  actions.append(storeAction(logOut, 'Program zapomni logowanie do tej hurtowni.'));
  if (store.supported || store.userAdded) {
    actions.append(storeAction(button('reteach-store', 'Naucz od nowa', store.id), 'Gdy sklep zmienił wygląd i ceny źle się czytają. Logowanie zostaje.'));
  }
  if (store.userAdded) actions.append(storeAction(button('remove-store', 'Usuń', store.id), 'Usuwa hurtownię z programu i wylogowuje z niej.'));

  const more = button('store-more', open ? 'Mniej' : 'Więcej');
  more.setAttribute('aria-expanded', String(open));
  more.setAttribute('aria-controls', actions.id);
  more.dataset['storeName'] = store.name;
  more.setAttribute('aria-label', `${more.textContent}: ${store.name}`);

  // The buttons stay outside the label, so clicking them never toggles the checkbox.
  const entry = document.createElement('div');
  entry.className = 'store-entry';
  entry.dataset['entry'] = store.id;
  // Shipping is asked only for the selected stores; entries typed for the others stay saved.
  entry.append(label, ...(checked ? shippingFields(store, settings) : []), more, actions);
  return entry;
}

/** The "Więcej" / "Mniej" button of a store was pressed. */
export function toggleActions(more: HTMLButtonElement): void {
  const entry = more.closest<HTMLElement>('.store-entry');
  const actions = entry?.querySelector<HTMLElement>('.store-actions');
  if (!entry || !actions) return;
  actions.hidden = !actions.hidden;
  more.textContent = actions.hidden ? 'Więcej' : 'Mniej';
  more.setAttribute('aria-expanded', String(!actions.hidden));
  more.setAttribute('aria-label', `${more.textContent}: ${more.dataset['storeName'] ?? ''}`);
}

/** Brings one store's row into view. */
export function revealStore(container: HTMLElement, storeId: string): void {
  showTab(container, 'stores');
  const entry = [...container.querySelectorAll<HTMLElement>('.store-entry')].find((e) => e.dataset['entry'] === storeId);
  entry?.scrollIntoView?.({ block: 'center' });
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

const UNITS: Record<StoreInfo['currency'], string> = { PLN: 'zł', EUR: '€', USD: '$', GBP: '£' };

/** The column's heading names the field on screen; its own label is read out. */
function shipField(name: string, store: StoreInfo, label: string, value: string, placeholder: string): HTMLLabelElement {
  const field = input('text', { name, value, placeholder, inputMode: 'decimal' });
  field.dataset['shipStore'] = store.id;
  const node = document.createElement('label');
  node.className = 'ship-field';
  const said = document.createElement('span');
  said.className = 'vh';
  said.textContent = `${label}, ${store.name}`;
  node.append(said, field, ` ${UNITS[store.currency]}`);
  return node;
}

/** A known amount as the user enters it: brutto, in the store's currency (VAT converted as in the badge). */
const gross = (n: number, known: ShippingInfo): number => convertVat(n, known.vat, 'brutto');

/** The user's shipping entry for a store; the placeholders show what the program itself knows. */
function shippingFields(store: StoreInfo, settings: Settings): HTMLLabelElement[] {
  const own = settings.shippingOverrides[store.id];
  const known = store.shipping;
  return [
    shipField('shipCost', store, 'Koszt wysyłki', own ? decimal(own.cost) : '', known ? decimal(gross(Math.min(...known.methods.map((m) => m.cost)), known)) : ''),
    shipField('shipFreeFrom', store, 'Darmowa wysyłka od', own?.freeFrom != null ? decimal(own.freeFrom) : '', known?.freeFrom !== undefined ? decimal(gross(known.freeFrom, known)) : ''),
  ];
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

/** A line about the program with the button that belongs to it. */
function appEntry(text: string, className: string, action: HTMLButtonElement, about: string, status = false): HTMLElement {
  const row = document.createElement('div');
  row.className = 'set-row app-entry';
  const said = document.createElement('span');
  said.className = className;
  said.textContent = text;
  if (status) said.setAttribute('role', 'status');
  row.append(said, action, note(about));
  return row;
}

/** The program itself: its version, its updates, where to report a mistake, its diagnostic files and the counter it reports to. */
function programFieldset(app: ProgramInfo, settings: Settings): HTMLFieldSetElement {
  const set = quietFieldset('Program');
  const version = appEntry(`Wersja ${app.version}`, 'app-name', button('check-updates', 'Sprawdź aktualizacje'), '');
  const line = version.querySelector<HTMLElement>('.set-note')!;
  line.classList.add('update-line');
  line.setAttribute('role', 'status');
  line.textContent = updateText(app.update);
  const count = input('checkbox', { name: 'countUse', checked: settings.countUse });
  set.append(
    version,
    appEntry('Coś nie działa?', 'app-name', button('report-bug', 'Zgłoś błąd'), 'Opisz, co się stało. Wiadomość trafi do autora programu.'),
    appEntry(diagnosticsText(app.diagnostics), 'app-name diagnostics-line', button('clear-diagnostics', 'Usuń zapisy'), 'Pliki z folderu Dokumenty\\GSMRadar, które pomagają poprawić odczyt hurtowni.', true),
    setting(
      labelled(count, 'Wysyłaj anonimową informację, że program jest używany'),
      count,
      'Autor widzi tylko, ile instalacji działa danego dnia, tygodnia i miesiąca.',
      'countUse',
    ),
  );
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

/** Every store in one table: which are searched and what their shipping costs. */
function storesFieldset(stores: StoreInfo[], settings: Settings, open: Set<string>): HTMLFieldSetElement {
  // Nothing is ticked for the user: a store is searched only once they tick it here.
  const selected = selectedStores(stores, settings);
  const set = quietFieldset('Hurtownie do przeszukiwania');
  const count = document.createElement('p');
  count.className = 'store-count';
  count.textContent = `wybrano ${selected.length} z ${stores.length}`;
  const head = document.createElement('div');
  head.className = 'store-head';
  head.append(count);
  // One click ticks every store, or, when all are ticked already, none.
  const all = stores.length > 0 && selected.length === stores.length;
  if (stores.length > 0) head.append(button('toggle-all-stores', all ? 'Odznacz wszystkie' : 'Zaznacz wszystkie'));
  head.append(button('add-store', 'Dodaj hurtownię'));
  set.append(head);
  if (stores.length === 0) return set;

  set.append(note('Zaznacz hurtownie, w których program ma szukać. Szare kwoty wysyłki program zna sam; wpisz własną, jeśli masz inną.', 'store-note'));
  // Named for the eye only: every field carries its own label.
  const columns = document.createElement('div');
  columns.className = 'store-columns';
  columns.setAttribute('aria-hidden', 'true');
  for (const text of ['Hurtownia', 'Wysyłka brutto', 'Darmowa od']) {
    const cap = document.createElement('span');
    cap.className = 'cap';
    cap.textContent = text;
    columns.append(cap);
  }
  set.append(columns, ...stores.map((store) => storeEntry(store, selected.includes(store), settings, open.has(store.id))));
  const foot = document.createElement('div');
  foot.className = 'store-foot';
  foot.append(note('Odznaczenie hurtowni nie wylogowuje z niej.'), button('log-out-all', 'Wyloguj ze wszystkich'));
  set.append(foot);
  return set;
}

/** How prices are compared and what the list of results shows. */
function resultsFieldset(settings: Settings): HTMLFieldSetElement {
  const set = quietFieldset('Ceny i wyniki');
  const vat = document.createElement('div');
  vat.className = 'set-line';
  vat.setAttribute('role', 'radiogroup');
  const vatName = document.createElement('span');
  vatName.id = 'vat-name';
  vatName.textContent = 'Porównuj ceny';
  vat.setAttribute('aria-labelledby', vatName.id);
  const choice = document.createElement('span');
  choice.className = 'choice';
  for (const mode of ['brutto', 'netto'] as const) {
    choice.append(labelled(input('radio', { name: 'compareVat', value: mode, checked: settings.compareVat === mode }), mode));
  }
  vat.append(vatName, choice);

  const timeout = input('number', { name: 'timeout', min: '5', max: '60', value: String(Math.round(settings.timeoutMs / 1000)) });
  const wait = labelled(timeout, 'Czekaj na hurtownię najwyżej', true);
  wait.append(' s');
  const inBrowser = input('checkbox', { name: 'openOffersInBrowser', checked: settings.openOffersInBrowser });
  const raw = input('checkbox', { name: 'rawResults', checked: settings.rawResults });
  set.append(
    setting(vat, vat, 'Ceny w złotówkach program przelicza na jeden tryb. Przeliczone mają znak ≈.', 'compareVat'),
    setting(
      labelled(inBrowser, 'Otwieraj oferty w mojej przeglądarce'),
      inBrowser,
      'Tam, gdzie zwykle kupujesz. Po wyłączeniu oferta otworzy się w oknie hurtowni w programie.',
      'openOffersInBrowser',
    ),
    setting(wait, timeout, 'Od 5 do 60 sekund. Zwiększ, gdy wolna hurtownia często nie zdąża odpowiedzieć.', 'timeout'),
    setting(
      labelled(raw, 'Nie filtruj wyników — pokazuj wszystko, co zwróci hurtownia'),
      raw,
      'Wyłącza też „tylko pasujące” i „tylko dostępne” nad listą ofert.',
      'rawResults',
    ),
  );
  return set;
}

/** The whole panel. Drawn again, it stays on the same part, with the same stores opened. */
export function renderSettings(
  container: HTMLElement,
  stores: StoreInfo[],
  settings: Settings,
  lexicon?: Lexicon,
  app?: ProgramInfo,
): void {
  const opened = [...container.querySelectorAll<HTMLElement>('.store-actions:not([hidden])')];
  const open = new Set(opened.map((e) => e.closest<HTMLElement>('.store-entry')?.dataset['entry'] ?? ''));
  const parts: [TabName, HTMLElement[]][] = [
    ['stores', [storesFieldset(stores, settings, open)]],
    ['results', [resultsFieldset(settings)]],
  ];
  if (lexicon) parts.push(['lexicon', renderLexicon(lexicon, settings)]);
  if (app) parts.push(['program', [programFieldset(app, settings)]]);
  const names = parts.map(([name]) => name);
  container.replaceChildren(bar(names), ...parts.map(([name, sheets]) => part(name, sheets)));
  showTab(container, names.find((n) => n === container.dataset['tab']) ?? 'stores');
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
