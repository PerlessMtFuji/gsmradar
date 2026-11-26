import type { Api, StoreInfo } from '../shared/api';
import { arrangeResults } from '../shared/arrange';
import { DEFAULT_SETTINGS, type Lexicon, type Product, type Settings, type StoreStatus } from '../shared/types';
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
const statusBar = $('status-bar');
const results = $('results');

let stores: StoreInfo[] = [];
let storeNames = new Map<string, string>();
let settings: Settings = DEFAULT_SETTINGS;
let lexicon: Lexicon = { synonyms: [], variants: [] };

let currentSearchId = 0;
let currentQuery = '';
const statuses = new Map<string, StoreStatus>();
const productsByStore = new Map<string, Product[]>();

function render(): void {
  renderStatusBar(statusBar, stores, statuses);
  const arranged = arrangeResults([...productsByStore.values()].flat(), {
    query: currentQuery,
    lexicon,
    onlyMatching: onlyMatching.checked,
    availableFirst: availableFirst.checked,
    compareVat: settings.compareVat,
  });
  renderResults(results, arranged, storeNames, settings.compareVat);
}

async function search(): Promise<void> {
  const query = queryInput.value.trim();
  if (query === '') return;
  lexicon = await window.api.getLexicon();
  statuses.clear();
  productsByStore.clear();
  currentQuery = query;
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
availableFirst.addEventListener('change', render);

results.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  if (target.closest('.show-hidden')) {
    onlyMatching.checked = false;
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

async function init(): Promise<void> {
  [stores, settings, lexicon] = await Promise.all([
    window.api.getStores(),
    window.api.getSettings(),
    window.api.getLexicon(),
  ]);
  storeNames = new Map(stores.map((s) => [s.id, s.name]));
  window.api.onStoreUpdate(apply);
  render();
  queryInput.focus();
}

void init();
