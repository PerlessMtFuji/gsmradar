import type { Api, StoreInfo } from '../shared/api';
import { arrangeResults, NO_FILTERS, type Filters } from '../shared/arrange';
import { DEFAULT_SETTINGS, type Lexicon, type Product, type Settings, type SortKey, type StoreStatus } from '../shared/types';
import { readFilters, renderFilters } from './filtersView';
import { readSettings, renderSettings } from './settingsView';
import { observeThumbs } from './thumbs';
import { renderResults, renderStatusBar } from './view';

declare global {
  interface Window {
    api: Api;
  }
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const form = $<HTMLFormElement>('search-form');
const queryInput = $<HTMLInputElement>('query');
const onlyMatching = $<HTMLInputElement>('only-matching');
const availableFirst = $<HTMLInputElement>('available-first');
const sortSelect = $<HTMLSelectElement>('sort');
const filtersBar = $('filters');
const statusBar = $('status-bar');
const results = $('results');
const settingsPanel = $('settings');
const settingsToggle = $('settings-toggle');

let stores: StoreInfo[] = [];
let storeNames = new Map<string, string>();
let settings: Settings = DEFAULT_SETTINGS;
let lexicon: Lexicon = { synonyms: [], variants: [] };
/** Narrows the current results only; every new search starts unfiltered. */
let filters: Filters = NO_FILTERS;

let currentSearchId = 0;
let currentQuery = '';
const statuses = new Map<string, StoreStatus>();
const productsByStore = new Map<string, Product[]>();

function render(): void {
  renderStatusBar(statusBar, stores, statuses);
  // A store switched off in settings disappears from the list at once, not only on the next search.
  const enabled = [...productsByStore].filter(([storeId]) => !settings.disabledStores.includes(storeId));
  const arranged = arrangeResults(enabled.flatMap(([, products]) => products), {
    query: currentQuery,
    lexicon,
    onlyMatching: onlyMatching.checked,
    compareVat: settings.compareVat,
    sort: settings.sort,
    availableFirst: settings.availableFirst,
    storeNames,
    filters,
  });
  renderFilterBar(arranged.facets);
  renderResults(results, arranged, storeNames, settings.compareVat);
  observeThumbs(results);
}

/** Re-renders the filter bar (its counts change) without losing the field the user is typing in. */
function renderFilterBar(facets: Parameters<typeof renderFilters>[1]): void {
  const active = document.activeElement;
  const typing = active instanceof HTMLInputElement && filtersBar.contains(active) ? active : null;
  const caret = typing ? { name: typing.name, start: typing.selectionStart, end: typing.selectionEnd } : null;
  renderFilters(filtersBar, facets, filters);
  if (!caret) return;
  const field = filtersBar.querySelector<HTMLInputElement>(`input[name=${caret.name}]`);
  field?.focus();
  if (field && caret.start !== null) field.setSelectionRange(caret.start, caret.end);
}

async function search(): Promise<void> {
  const query = queryInput.value.trim();
  if (query === '') return;
  lexicon = await window.api.getLexicon();
  statuses.clear();
  productsByStore.clear();
  currentQuery = query;
  filters = NO_FILTERS;
  // Updates may arrive before the id resolves; 0 never matches a real search.
  currentSearchId = 0;
  const pending = window.api.search(query);
  render();
  currentSearchId = await pending;
  for (const update of early.splice(0)) apply(update);
}

/** Updates that arrived while the search id was still on its way back. */
const early: Parameters<Parameters<Api['onStoreUpdate']>[0]>[0][] = [];

function apply(update: (typeof early)[number]): void {
  if (currentSearchId === 0) {
    early.push(update);
    return;
  }
  if (update.searchId !== currentSearchId) return;
  statuses.set(update.storeId, update.status);
  productsByStore.set(update.storeId, update.products);
  render();
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void search();
});
onlyMatching.addEventListener('change', render);

// Sort order and "available first" are remembered between runs.
async function saveSort(): Promise<void> {
  settings = await window.api.setSettings({
    ...settings,
    sort: sortSelect.value as SortKey,
    availableFirst: availableFirst.checked,
  });
  render();
}
sortSelect.addEventListener('change', () => void saveSort());
availableFirst.addEventListener('change', () => void saveSort());

filtersBar.addEventListener('input', () => {
  filters = readFilters(filtersBar);
  render();
});

filtersBar.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const toggle = target.closest<HTMLButtonElement>('button[aria-pressed]');
  if (toggle) {
    toggle.setAttribute('aria-pressed', String(toggle.getAttribute('aria-pressed') !== 'true'));
    filters = readFilters(filtersBar);
    render();
  } else if (target.closest('.clear-filters')) {
    filters = NO_FILTERS;
    render();
  }
});

results.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  if (target.closest('.show-hidden')) {
    onlyMatching.checked = false;
    render();
    return;
  }
  if (target.closest('.clear-filters')) {
    filters = NO_FILTERS;
    render();
    return;
  }
  const row = target.closest<HTMLElement>('tr.result');
  const storeId = row?.dataset['storeId'];
  if (storeId) void window.api.openStore(storeId, row?.dataset['url']);
});

statusBar.addEventListener('click', (event) => {
  const storeId = (event.target as HTMLElement).closest<HTMLElement>('button.store')?.dataset['storeId'];
  if (storeId) void window.api.openStore(storeId);
});

settingsToggle.addEventListener('click', () => {
  settingsPanel.hidden = !settingsPanel.hidden;
  if (!settingsPanel.hidden) renderSettings(settingsPanel, stores, settings);
});

// Every change is saved at once; the VAT mode re-sorts the list that is already on screen.
settingsPanel.addEventListener('change', async () => {
  settings = await window.api.setSettings(readSettings(settingsPanel, settings));
  render();
});

settingsPanel.addEventListener('click', (event) => {
  if ((event.target as HTMLElement).closest('.edit-lexicon')) void window.api.openLexiconFile();
});

async function init(): Promise<void> {
  [stores, settings, lexicon] = await Promise.all([
    window.api.getStores(),
    window.api.getSettings(),
    window.api.getLexicon(),
  ]);
  storeNames = new Map(stores.map((s) => [s.id, s.name]));
  sortSelect.value = settings.sort;
  availableFirst.checked = settings.availableFirst;
  window.api.onStoreUpdate(apply);
  render();
  queryInput.focus();
}

void init();
