import type { Api, StoreInfo, UpdateState } from '../shared/api';
import { arrangeResults, NO_FILTERS, type Filters, type ResultSection } from '../shared/arrange';
import { clampScale, dropStore, enableStore, selectedStores, toggleFavorite } from '../shared/settings';
import { effectiveShipping } from '../shared/shipping';
import { DEFAULT_SETTINGS, type Lexicon, type Product, type Quality, type ResultView, type Settings, type SortKey, type StoreStatus } from '../shared/types';
import { renderBanner } from './bannerView';
import { createFilterBar } from './filtersView';
import { play, snapshot } from './motion';
import { addGroup, addSynonym, addVariant, removeGroup, removeSynonym, removeVariant } from '../shared/lexicon';
import { lexiconAdd, lexiconClick, type LexiconEdit } from './lexiconView';
import { pickTab, type ProgramInfo, readSettings, renderDiagnosticsLine, renderSettings, renderUpdateLine, revealStore, showTab, tabAfterKey, type TabName, toggleActions } from './settingsView';
import { createReportDialog } from './reportView';
import { loginRowsAfter, startEnds } from './startState';
import { firstSearchHint, renderLoginCard, renderPicker } from './startView';
import { observeThumbs, resetThumbCache } from './thumbs';
import { answeredText, renderStores, storeState } from './storesView';
import { offersText, renderResults, sectionOpen } from './view';

declare global {
  interface Window {
    api: Api;
  }
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const form = $<HTMLFormElement>('search-form');
const queryInput = $<HTMLInputElement>('query');
const onlyMatching = $<HTMLInputElement>('only-matching');
const onlyAvailable = $<HTMLInputElement>('only-available');
const sortSelect = $<HTMLSelectElement>('sort');
const scaleInput = $<HTMLInputElement>('scale');
const viewButtons: Record<ResultView, HTMLElement> = { list: $('view-list'), grid: $('view-grid') };
const filtersBar = createFilterBar($('filters'), (next) => {
  filters = next;
  render();
});
const results = $('results');
const toolbar = $('toolbar');
const summary = $('summary');
const storesColumn = $('stores');
const startCard = $('start-card');
const settingsPanel = $('settings');
const banner = $('banner');
const settingsToggles = [$('settings-link')];
const reportDialog = createReportDialog(window.api, (id) => storeNames.get(id));

let stores: StoreInfo[] = [];
let storeNames = new Map<string, string>();
let ownStores = new Set<string>();
let settings: Settings = DEFAULT_SETTINGS;
/** The stores and settings have arrived; until then nothing is known about the selection. */
let loaded = false;
let lexicon: Lexicon = { synonyms: [], variants: [] };
let appInfo: ProgramInfo = { version: '', update: { kind: 'idle' } };
/** The notice about the counter is on screen: from the first run that has one until a click on it. */
let countNotice = false;
/** Narrows the current results only; every new search starts unfiltered. */
let filters: Filters = NO_FILTERS;
/** The store the results are narrowed to from the stores column, or null. */
let storeFilter: string | null = null;

/** The id of the search on screen; 0 before the first one. */
let currentSearchId = 0;
let currentQuery = '';
const statuses = new Map<string, StoreStatus>();
const productsByStore = new Map<string, Product[]>();
/** The user's own open/closed choice per quality section; forgotten by every new search. */
const toggled = new Map<Quality, boolean>();
let sections: ResultSection[] = [];

// Onboarding: what the window remembers until it closes. Only `settings.startDone` is saved.
/** The sheet for choosing stores stands in place of the results. */
let picking = false;
/** The sheet asks for a store: a search was started with none selected. */
let asking = false;
/** The rows of the login card: store id → whether "Zaloguj" was clicked. Outlives the statuses, which every search clears. */
let loginRows = new Map<string, boolean>();
/** A search was started since the program started; the hint is only for the time before it. */
let searchedOnce = false;
/** A store has finished searching since the program started; the login card waits for it. */
let answeredOnce = false;

/**
 * Changes the settings in memory at once and saves them. What comes back is taken only while nothing newer
 * stands in memory, so a late answer to an older save never undoes a later change.
 * Until the saved settings have loaded nothing is changed: the defaults in memory would replace them all.
 */
function save(next: Settings): void {
  if (!loaded) return;
  settings = next;
  void window.api.setSettings(next).then((saved) => {
    if (settings === next) settings = saved;
  });
}

/**
 * The stores column, the login card and the results are drawn anew on every render. When the keyboard is on
 * an offer, a store, a notice action or a button of the card, this remembers which one and returns how to
 * find its new element; null when focus is anywhere else.
 */
function focusedTarget(): (() => HTMLElement | undefined) | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return null;
  if (active.matches('button.offer') && results.contains(active)) {
    const row = active.closest<HTMLElement>('tr.result');
    const url = row?.dataset['url'];
    const storeId = row?.dataset['storeId'];
    return () =>
      [...results.querySelectorAll<HTMLElement>('tr.result')]
        .find((tr) => tr.dataset['url'] === url && tr.dataset['storeId'] === storeId)
        ?.querySelector<HTMLElement>('button.offer') ?? undefined;
  }
  if (active.matches('button.store, button.store-open, button.store-favorite') && storesColumn.contains(active)) {
    const storeId = active.dataset['storeId'];
    const within = active.closest('.notices') ? '.notices' : '.store-list';
    // In the list a store has three buttons: its star, the row that narrows the results and the one that opens its window.
    const kind = ['button.store-filter', 'button.store-favorite'].find((k) => active.matches(k)) ?? 'button.store-open';
    return () => [...storesColumn.querySelectorAll<HTMLElement>(`${within} ${kind}`)].find((b) => b.dataset['storeId'] === storeId);
  }
  if (active.matches('button.start-login-open, button.start-hide') && startCard.contains(active)) {
    const logins = (): HTMLElement[] => [...startCard.querySelectorAll<HTMLElement>('button.start-login-open')];
    const hide = (): HTMLElement => startCard.querySelector<HTMLElement>('button.start-hide') ?? queryInput;
    const place = logins().indexOf(active);
    if (place < 0) return hide;
    const storeId = active.dataset['storeId'];
    // A row that left hands the keyboard to the one now in its place, else to the last one.
    return () => {
      const now = logins();
      return now.find((b) => b.dataset['storeId'] === storeId) ?? now[place] ?? now.at(-1) ?? hide();
    };
  }
  return null;
}

/** The width, as it would be at the normal size, under which an enlarged list no longer fits its columns side by side. */
const STACK_BELOW = 900;

/** The size and the layout of the offers: one number the stylesheet multiplies by, and the view's name. */
function applyLook(): void {
  results.style.setProperty('--k', String(settings.resultScale / 100));
  results.dataset['view'] = settings.resultView;
  // An enlarged list in a window that has no room for all its columns puts store and availability under the title.
  const k = settings.resultScale / 100;
  results.toggleAttribute('data-stack', k > 1 && results.clientWidth / k < STACK_BELOW);
  for (const [view, button] of Object.entries(viewButtons)) button.setAttribute('aria-pressed', String(view === settings.resultView));
}

function render(): void {
  const refocus = focusedTarget();
  // Only the stores the user selected exist for the window: the column, the statuses and the rows.
  const selected = selectedStores(stores, settings);
  // The results can be narrowed only to a store that has some: one that lost them, was deselected or removed lets go.
  if (storeFilter !== null && (statuses.get(storeFilter)?.kind !== 'ok' || !selected.some((s) => s.id === storeFilter))) storeFilter = null;
  // With nothing selected the sheet opens by itself; it stays until "Gotowe", a search or the closed settings.
  if (selected.length === 0) {
    picking = true;
    // A search of stores no longer selected has nothing left to show.
    if (currentQuery !== '') resetResults('');
  } else asking = false;
  const cardStores = renderCard(selected);
  const favorites = new Set(settings.favoriteStores);
  renderStores(storesColumn, selected, statuses, storeFilter, cardStores, favorites);
  $('answered').textContent = answeredText(selected, statuses);
  const shown = storeFilter === null ? [...productsByStore.values()].flat() : (productsByStore.get(storeFilter) ?? []);
  const arranged = arrangeResults(shown, {
    query: currentQuery,
    lexicon,
    onlyMatching: !settings.rawResults && onlyMatching.checked,
    onlyAvailable: !settings.rawResults && onlyAvailable.checked,
    synonyms: settings.useSynonyms,
    variants: settings.useVariants,
    compareVat: settings.compareVat,
    sort: settings.sort,
    storeNames,
    filters,
  });
  filtersBar.update(arranged.facets, filters);
  // With the filtering switched off in the settings these two would do nothing.
  for (const box of [onlyMatching, onlyAvailable]) box.closest('label')!.hidden = settings.rawResults;
  const shippingByStore = new Map(stores.map((s) => [s.id, effectiveShipping(s.shipping, settings.shippingOverrides[s.id], s.currency)]));
  sections = arranged.sections;
  const anyConverted = sections.some((s) => s.groups.some((g) => g.rows.some((r) => r.converted)));
  // The toolbar narrows and sorts results: without a search or under the sheet it has nothing to act on.
  // The open settings panel keeps it hidden too.
  toolbar.hidden = !settingsPanel.hidden || currentQuery === '' || picking;
  if (picking || (!settings.startDone && !searchedOnce)) {
    summary.textContent = '';
    applyLook();
    if (picking) renderPicker(results, stores, new Set(settings.enabledStores), asking);
    // Drawn once: nothing in it changes, and the focus on an example stays.
    else if (!results.querySelector('.start-hint')) results.replaceChildren(firstSearchHint());
    refocus?.()?.focus({ preventScroll: true });
    return;
  }
  // Where the offers are now, so they can move to their new places instead of jumping.
  const before = snapshot(results);
  applyLook();
  renderResults(results, arranged, storeNames, settings.compareVat, ownStores, shippingByStore, toggled, favorites);
  observeThumbs(results);
  // A price is converted when the store gave it in the other VAT mode than the one compared; "≈" marks it.
  const legend = anyConverted ? ` · ≈ przeliczone z ${settings.compareVat === 'brutto' ? 'netto' : 'brutto'}` : '';
  summary.textContent =
    currentQuery === ''
      ? ''
      : `${offersText(sections.reduce((sum, s) => sum + s.count, 0))} · ceny ${settings.compareVat}${legend}${settings.rawResults ? ' · bez filtrowania' : ''}`;
  // The orange bar is explained only while an offer on screen carries it.
  if (summary.textContent !== '' && results.querySelector('tr.cheapest')) {
    const bar = document.createElement('span');
    bar.className = 'bar-legend';
    bar.textContent = 'najtańsza w sekcji';
    summary.append(' · ', bar);
  }
  if (sections.length === 0 && arranged.hidden.notMatching === 0 && arranged.hidden.unavailable === 0 && arranged.hidden.filtered === 0) {
    const note = emptyNote(selected);
    if (note) results.replaceChildren(note);
  }
  if (storeFilter !== null) results.prepend(storeFilterNote(storeNames.get(storeFilter) ?? storeFilter));
  play(results, before);
  // A store update must not take the keyboard away, nor scroll the list to follow it.
  refocus?.()?.focus({ preventScroll: true });
}

/**
 * Draws the login card once a store has answered, as long as onboarding lasts. Returns the stores with a row
 * on the card, whose login the red slip then leaves out.
 */
function renderCard(selected: StoreInfo[]): ReadonlySet<string> {
  const shown = !settings.startDone && answeredOnce;
  const inCard = shown ? selected.filter((s) => loginRows.has(s.id)) : [];
  const rows = inCard.map((s) => ({ id: s.id, name: s.name, pricesNeedLogin: s.pricesNeedLogin === true, opened: loginRows.get(s.id) === true }));
  renderLoginCard(startCard, rows, shown && selected.some((s) => s.loginUnchecked && !loginRows.has(s.id)));
  return new Set(rows.map((r) => r.id));
}

/** Says the list holds one store's offers only, with the way back to all of them. */
function storeFilterNote(name: string): HTMLElement {
  const note = document.createElement('p');
  note.className = 'store-filter-note';
  const all = document.createElement('button');
  all.type = 'button';
  all.className = 'show-all-stores';
  all.textContent = 'pokaż wszystkie';
  note.append(`Tylko ${name} — `, all);
  return note;
}

/**
 * What to say under an empty result, or null. Only a store that answered (done) says "nothing";
 * one that needs the user (login, error, timeout) has not answered, and neither has one whose
 * empty result is unsure (its page may have changed). While any store is still working nothing is claimed.
 */
function emptyNote(selected: StoreInfo[]): HTMLElement | null {
  if (currentQuery === '') return null;
  const states = selected.map((s) => {
    const status = statuses.get(s.id);
    return status?.kind === 'empty' && status.unsure ? 'action' : storeState(status);
  });
  if (states.some((state) => state === 'idle' || state === 'busy')) return null;
  const answered = states.filter((state) => state === 'done').length;
  if (answered === 0) return null;
  const note = document.createElement('p');
  note.className = 'empty-note';
  const who = answered === states.length ? 'Żadna hurtownia nie znalazła nic' : 'Hurtownie, które odpowiedziały, nie znalazły nic';
  note.textContent = `${who} dla „${currentQuery}”.`;
  return note;
}

/** Forgets what the stores outside the selection last said, so a store ticked again starts clean. */
function pruneUnselected(): void {
  for (const storeId of [...statuses.keys(), ...productsByStore.keys()]) {
    if (settings.enabledStores.includes(storeId)) continue;
    statuses.delete(storeId);
    productsByStore.delete(storeId);
  }
  updateLoginRows();
}

/** Brings the rows of the login card in step with the selection and the statuses. */
function updateLoginRows(): void {
  loginRows = loginRowsAfter(loginRows, selectedStores(stores, settings).map((s) => s.id), statuses);
}

/** The settings panel takes the place of the toolbar and the results. */
function openSettings(): void {
  toolbar.hidden = true;
  results.hidden = true;
  settingsPanel.hidden = false;
  syncSettingsToggles();
  // Opened anew, it shows the part used last, with every store's extra actions put away.
  settingsPanel.replaceChildren();
  renderSettings(settingsPanel, stores, settings, lexicon, appInfo);
  // With no store chosen yet, choosing them is what the panel was opened for.
  if (selectedStores(stores, settings).length === 0) showTab(settingsPanel, 'stores');
  settingsPanel.querySelector<HTMLElement>('.close-settings')?.focus();
  void countDiagnostics();
}

/** The files come and go while the settings are closed, so they are counted anew each time. */
async function countDiagnostics(): Promise<void> {
  const diagnostics = await window.api.countDiagnostics();
  appInfo = { ...appInfo, diagnostics };
  renderDiagnosticsLine(settingsPanel, diagnostics);
}

function syncSettingsToggles(): void {
  for (const toggle of settingsToggles) toggle.setAttribute('aria-expanded', String(!settingsPanel.hidden));
}

function closeSettings(): void {
  settingsPanel.hidden = true;
  syncSettingsToggles();
  results.hidden = false;
  // Stores chosen in the settings need no sheet.
  if (selectedStores(stores, settings).length > 0) picking = false;
  // Draws the toolbar again as the current results want them.
  render();
  queryInput.focus();
}

function toggleSettings(): void {
  if (settingsPanel.hidden) openSettings();
  else closeSettings();
}

async function search(): Promise<void> {
  if (!loaded) return;
  // With no store selected there is nothing to search: the sheet says so, whatever the phrase.
  if (selectedStores(stores, settings).length === 0) {
    asking = true;
    if (settingsPanel.hidden) render();
    else closeSettings();
    results.querySelector<HTMLElement>('input[name=start-store]')?.focus();
    return;
  }
  const query = queryInput.value.trim();
  if (query === '') return;
  lexicon = await window.api.getLexicon();
  // Until the id is known this may be a repeat of the running search, which changes nothing: what is on screen stays.
  const id = await window.api.search(query);
  // A newer search, submitted right after this one, is already on screen.
  if (id < currentSearchId) return;
  if (id > currentSearchId) {
    currentSearchId = id;
    searchedOnce = true;
    resetResults(query);
  }
  picking = false;
  // The results are what a search is for: open settings give way to them. Only now, with the query set,
  // or the hint for the first search would show for a moment.
  if (settingsPanel.hidden) render();
  else closeSettings();
  // What came for a still newer search goes back to waiting for its id.
  for (const update of early.splice(0)) apply(update);
}

/** Empties the window for the results of `query` ('': as before a search); nothing chosen for the previous results carries over. */
function resetResults(query: string): void {
  currentQuery = query;
  statuses.clear();
  productsByStore.clear();
  filters = NO_FILTERS;
  storeFilter = null;
  // "pokaż" under the previous results switched these off for those results only.
  onlyMatching.checked = settings.onlyMatching;
  onlyAvailable.checked = settings.onlyAvailable;
  toggled.clear();
  filtersBar.reset();
  resetThumbCache();
}

/** Updates of a search whose id is still on its way back. */
const early: Parameters<Parameters<Api['onStoreUpdate']>[0]>[0][] = [];

function apply(update: (typeof early)[number]): void {
  // Ids only grow: a higher one belongs to a search just started.
  if (update.searchId > currentSearchId) {
    early.push(update);
    return;
  }
  if (update.searchId < currentSearchId) return;
  // A store removed while it was still searching stays gone.
  if (!storeNames.has(update.storeId)) return;
  // So does a store taken out of the selection meanwhile.
  if (!settings.enabledStores.includes(update.storeId)) return;
  statuses.set(update.storeId, update.status);
  productsByStore.set(update.storeId, update.products);
  const state = storeState(update.status);
  if (state === 'done' || state === 'action') answeredOnce = true;
  updateLoginRows();
  if (!settings.startDone && startEnds(selectedStores(stores, settings), statuses, loginRows)) save({ ...settings, startDone: true });
  render();
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void search();
});
// What the user ticks and unticks is remembered between runs, the sort order below too.
onlyMatching.addEventListener('change', () => {
  save({ ...settings, onlyMatching: onlyMatching.checked });
  render();
});
onlyAvailable.addEventListener('change', () => {
  save({ ...settings, onlyAvailable: onlyAvailable.checked });
  render();
});

sortSelect.addEventListener('change', () => {
  save({ ...settings, sort: sortSelect.value as SortKey });
  render();
});

// The size follows the slider as it moves, so the effect shows on the results at once; it is saved when the slider is let go.
scaleInput.addEventListener('input', () => {
  settings = { ...settings, resultScale: clampScale(Number(scaleInput.value)) };
  applyLook();
});
scaleInput.addEventListener('change', () => {
  save({ ...settings, resultScale: clampScale(Number(scaleInput.value)) });
  applyLook();
});

window.addEventListener('resize', applyLook);

for (const [view, button] of Object.entries(viewButtons) as [ResultView, HTMLElement][]) {
  button.addEventListener('click', () => {
    if (settings.resultView === view) return;
    save({ ...settings, resultView: view });
    render();
  });
}

results.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  if (target.closest('.start-add')) {
    void window.api.addStore();
    return;
  }
  if (target.closest('.start-all')) {
    const all = selectedStores(stores, settings).length === stores.length;
    selectStores({ ...settings, enabledStores: all ? [] : stores.map((s) => s.id) });
    return;
  }
  if (target.closest('.start-done')) {
    if (queryInput.value.trim() === '') {
      picking = false;
      render();
    } else void search();
    // The button goes away with the sheet.
    queryInput.focus();
    return;
  }
  const example = target.closest<HTMLElement>('.start-example')?.dataset['query'];
  if (example !== undefined) {
    queryInput.value = example;
    void search();
    queryInput.focus();
    return;
  }
  const quality = target.closest<HTMLElement>('.sec-head')?.closest<HTMLElement>('.sec')?.dataset['quality'] as Quality | undefined;
  if (quality) {
    toggled.set(quality, !sectionOpen(quality, sections, toggled));
    render();
    // The headers are drawn anew; keep the keyboard on the one just used.
    results.querySelector<HTMLElement>(`.sec[data-quality="${quality}"] .sec-head`)?.focus();
    return;
  }
  if (target.closest('.show-all-stores')) {
    storeFilter = null;
    render();
    return;
  }
  if (target.closest('.show-hidden')) {
    onlyMatching.checked = false;
    render();
    return;
  }
  if (target.closest('.show-unavailable')) {
    onlyAvailable.checked = false;
    render();
    return;
  }
  if (target.closest('.clear-filters')) {
    filters = NO_FILTERS;
    filtersBar.reset();
    render();
    return;
  }
  const row = target.closest<HTMLElement>('tr.result');
  const storeId = row?.dataset['storeId'];
  if (storeId) void window.api.openStore(storeId, row?.dataset['url']);
});

results.addEventListener('change', (event) => {
  const box = event.target;
  if (!(box instanceof HTMLInputElement) || box.name !== 'start-store') return;
  selectStores(box.checked ? enableStore(settings, box.value) : dropStore(settings, box.value));
});

/** A selection changed in the sheet is saved and applied at once, like one changed in the settings. */
function selectStores(next: Settings): void {
  save(next);
  pruneUnselected();
  render();
}

startCard.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const login = target.closest<HTMLElement>('button.start-login-open')?.dataset['storeId'];
  if (login) {
    void window.api.loginStore(login);
    loginRows.set(login, true);
    render();
  } else if (target.closest('button.start-hide')) {
    save({ ...settings, startDone: true });
    render();
    queryInput.focus();
  }
});

storesColumn.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const open = target.closest<HTMLElement>('button.store-open')?.dataset['storeId'];
  if (open) {
    void window.api.openStore(open);
    return;
  }
  const favorite = target.closest<HTMLElement>('button.store-favorite')?.dataset['storeId'];
  if (favorite) {
    save(toggleFavorite(settings, favorite));
    render();
    return;
  }
  // The row of a store with results narrows the list to it; the same row again shows every store.
  const narrow = target.closest<HTMLElement>('button.store-filter:not([aria-disabled="true"])')?.dataset['storeId'];
  if (!narrow) return;
  storeFilter = storeFilter === narrow ? null : narrow;
  render();
});

for (const toggle of settingsToggles) toggle.addEventListener('click', toggleSettings);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !settingsPanel.hidden) closeSettings();
});

// Every change is saved at once; the VAT mode re-sorts the list that is already on screen.
settingsPanel.addEventListener('change', (event) => {
  const changed = event.target;
  // The synonym editor saves on its own buttons and Enter, not when a half-typed word loses focus.
  const lexiconSwitch = changed instanceof HTMLInputElement && changed.classList.contains('lex-switch') ? changed.name : undefined;
  if (lexiconSwitch === undefined && changed instanceof HTMLElement && changed.closest('.lexicon')) return;
  const storeId = changed instanceof HTMLInputElement && changed.name === 'store' ? changed.value : undefined;
  save(readSettings(settingsPanel, settings));
  pruneUnselected();
  // A changed selection changes the count and the shipping fields; other fields leave the panel as typed.
  if (storeId !== undefined && !settingsPanel.hidden) {
    redrawSettings();
    [...settingsPanel.querySelectorAll<HTMLInputElement>('input[name=store]')].find((box) => box.value === storeId)?.focus({ preventScroll: true });
  }
  // Switched off, the editor folds down to its switch.
  if (lexiconSwitch !== undefined && !settingsPanel.hidden) {
    redrawSettings();
    settingsPanel.querySelector<HTMLElement>(`input[name=${lexiconSwitch}]`)?.focus({ preventScroll: true });
  }
  render();
});

settingsPanel.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const edit = lexiconClick(target);
  if (edit) void editLexicon(edit);
  else if (target.closest('.settings-tab')) pickTab(settingsPanel, target.closest<HTMLElement>('.settings-tab')!.dataset['tab'] as TabName);
  else if (target.closest('.store-more')) toggleActions(target.closest<HTMLButtonElement>('.store-more')!);
  else if (target.closest('.toggle-all-stores')) toggleAllStores();
  else if (target.closest('.log-out-all')) void window.api.logOut(null);
  else if (target.closest('.close-settings')) closeSettings();
  else if (target.closest('.add-store')) void window.api.addStore();
  else if (target.closest('.check-updates')) void window.api.checkUpdates();
  else if (target.closest('.report-bug')) void reportDialog.open();
  else if (target.closest('.clear-diagnostics')) void window.api.clearDiagnostics().then(countDiagnostics);
  else {
    const reteach = target.closest<HTMLElement>('button.reteach-store')?.dataset['storeId'];
    const remove = target.closest<HTMLElement>('button.remove-store')?.dataset['storeId'];
    const logOut = target.closest<HTMLElement>('button.log-out')?.dataset['storeId'];
    if (reteach) void window.api.reteachStore(reteach);
    else if (remove) void window.api.removeStore(remove);
    else if (logOut) void window.api.logOut(logOut);
  }
});

/** Ticks every store, or none when all are ticked; saved and applied like a single tick. */
function toggleAllStores(): void {
  const boxes = [...settingsPanel.querySelectorAll<HTMLInputElement>('input[name=store]')];
  const tick = !boxes.every((b) => b.checked);
  for (const box of boxes) box.checked = tick;
  save(readSettings(settingsPanel, settings));
  pruneUnselected();
  if (!settingsPanel.hidden) {
    renderSettings(settingsPanel, stores, settings, lexicon, appInfo);
    settingsPanel.querySelector<HTMLElement>('.toggle-all-stores')?.focus({ preventScroll: true });
  }
  render();
}

settingsPanel.addEventListener('keydown', (event) => {
  const tab = event.target instanceof HTMLElement && event.target.classList.contains('settings-tab') ? event.target : null;
  const to = tab && tabAfterKey(tab, event.key);
  if (to) {
    event.preventDefault();
    pickTab(settingsPanel, to);
    settingsPanel.querySelector<HTMLElement>(`.settings-tab[data-tab=${to}]`)?.focus({ preventScroll: true });
    return;
  }
  const field = event.target;
  if (event.key !== 'Enter' || !(field instanceof HTMLInputElement) || !field.classList.contains('lex-input')) return;
  event.preventDefault();
  const edit = lexiconAdd(field);
  if (edit) void editLexicon(edit);
});

function applyEdit(l: Lexicon, edit: LexiconEdit): Lexicon {
  switch (edit.type) {
    case 'add-synonym':
      return addSynonym(l, edit.group, edit.text);
    case 'remove-synonym':
      return removeSynonym(l, edit.group, edit.index);
    case 'add-group':
      return addGroup(l, edit.text);
    case 'remove-group':
      return removeGroup(l, edit.group);
    case 'add-variant':
      return addVariant(l, edit.text);
    case 'remove-variant':
      return removeVariant(l, edit.index);
    case 'reset':
      return l;
  }
}

/** Where the keyboard goes after an edit redraws the editor: the field that adds to the same place. */
function focusAfter(edit: LexiconEdit, groups: number): void {
  const field = (selector: string): HTMLInputElement | null => settingsPanel.querySelector<HTMLInputElement>(selector);
  let next: HTMLElement | null = null;
  if (edit.type === 'add-synonym' || edit.type === 'remove-synonym') {
    next = field(`.lex-input[data-group="${edit.group}"]`) ?? field('.lex-input[data-add="group"]');
  } else if (edit.type === 'add-group') next = field(`.lex-input[data-group="${groups - 1}"]`);
  else if (edit.type === 'remove-group') next = field('.lex-input[data-add="group"]');
  else if (edit.type === 'reset') next = settingsPanel.querySelector('.lex-reset-button');
  else next = field('.lex-input[data-add="variant"]');
  next?.focus({ preventScroll: true });
}

/** Draws the open panel in place: whatever scrolls (the column, or the page in a narrow window) stays where it was. */
function redrawSettings(): void {
  const scrollers = [settingsPanel, $('main-col'), $('layout'), document.scrollingElement].filter((e): e is Element => e instanceof Element);
  const kept = scrollers.map((e) => e.scrollTop);
  renderSettings(settingsPanel, stores, settings, lexicon, appInfo);
  scrollers.forEach((e, i) => (e.scrollTop = kept[i] ?? 0));
}

/** Every edit is saved at once and counts from the next search, like the rest of the settings. */
async function editLexicon(edit: LexiconEdit): Promise<void> {
  // As in save(): the empty lexicon in memory would replace the saved one.
  if (!loaded) return;
  if (edit.type === 'reset') {
    if (!window.confirm('Przywrócić synonimy i warianty, z którymi program przychodzi? Twoje zmiany przepadną.')) return;
    lexicon = await window.api.resetLexicon();
  } else {
    const next = applyEdit(lexicon, edit);
    if (next === lexicon) return;
    lexicon = await window.api.setLexicon(next);
  }
  if (settingsPanel.hidden) return;
  redrawSettings();
  focusAfter(edit, lexicon.synonyms.length);
}

function drawBanner(): void {
  renderBanner(banner, { update: appInfo.update, countNotice });
}

banner.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  if (target.closest('.banner-restart')) {
    void window.api.restartToUpdate();
    return;
  }
  if (target.closest('.banner-release')) {
    void window.api.openRelease();
    return;
  }
  const decline = target.closest('.banner-decline') !== null;
  if (!decline && !target.closest('.banner-ok')) return;
  countNotice = false;
  if (decline) {
    save({ ...settings, countUse: false });
    // Open settings are read back whole at their next change: a box left ticked would switch the counter on again.
    const box = settingsPanel.querySelector<HTMLInputElement>('input[name=countUse]');
    if (box) box.checked = false;
  }
  drawBanner();
  queryInput.focus();
});

function setStores(next: StoreInfo[]): void {
  stores = next;
  storeNames = new Map(stores.map((s) => [s.id, s.name]));
  ownStores = new Set(stores.filter((s) => s.userAdded).map((s) => s.id));
}

/** A removed store takes its status and rows along; a new one is selected and waits for the next search. */
function storesChanged(next: StoreInfo[]): void {
  const added = next.filter((s) => !storeNames.has(s.id));
  setStores(next);
  // The main process drops a removed store from the saved selection and selects one the user has just added;
  // the copy here follows.
  settings = { ...settings, enabledStores: settings.enabledStores.filter((id) => storeNames.has(id)) };
  for (const store of added) settings = enableStore(settings, store.id);
  pruneUnselected();
  if (!settingsPanel.hidden) {
    redrawSettings();
    // A store just added stands at the end of the list: show it.
    const last = added.at(-1);
    if (last) revealStore(settingsPanel, last.id);
  }
  render();
}

/** Follows the program's own update. Kept apart from the other answers: a slow one must not bring back an older state. */
async function followUpdates(): Promise<void> {
  window.api.onUpdateState((update) => {
    appInfo = { ...appInfo, update };
    drawBanner();
    if (!settingsPanel.hidden) renderUpdateLine(settingsPanel, update);
  });
  const info = await window.api.getAppInfo();
  // The diagnostic files may have been counted meanwhile.
  appInfo = { ...appInfo, ...info };
  drawBanner();
}

async function init(): Promise<void> {
  const following = followUpdates();
  let initial: StoreInfo[];
  [initial, settings, lexicon] = await Promise.all([
    window.api.getStores(),
    window.api.getSettings(),
    window.api.getLexicon(),
  ]);
  await following;
  setStores(initial);
  loaded = true;
  if (!settings.countNoticeSeen) {
    // Shown is enough: the counter is on by default, and a click is not a condition for it.
    countNotice = true;
    save({ ...settings, countNoticeSeen: true });
    drawBanner();
  }
  // Anything drawn before this saw no stores and opened the sheet.
  picking = false;
  sortSelect.value = settings.sort;
  scaleInput.value = String(settings.resultScale);
  onlyMatching.checked = settings.onlyMatching;
  onlyAvailable.checked = settings.onlyAvailable;
  window.api.onStoreUpdate(apply);
  window.api.onStoresChanged(storesChanged);
  render();
  // Settings opened that early show the defaults: drawn anew they show what was loaded.
  if (settingsPanel.hidden) queryInput.focus();
  else openSettings();
}

void init();
