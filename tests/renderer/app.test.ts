// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api, StoreInfo } from '../../src/shared/api';
import { DEFAULT_SETTINGS, type Product, type Settings, type StoreUpdate } from '../../src/shared/types';

const html = readFileSync(resolve(__dirname, '../../src/renderer/index.html'), 'utf-8');

const product = (over: Partial<Product> = {}): Product => ({
  storeId: 'gsmok',
  title: 'LCD iPhone 13 czarny',
  price: { amount: 129, currency: 'PLN', vatMode: 'netto', text: '129,00 zł' },
  availabilityText: 'Dostępny',
  inStock: true,
  url: 'https://gsmok.pl/p/1',
  ...over,
});

let push: (u: StoreUpdate) => void;
let changeStores: (stores: StoreInfo[]) => void;
let api: { [K in keyof Api]: ReturnType<typeof vi.fn> };
let initialStores: StoreInfo[] = [{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }];
let settings: Settings = { ...DEFAULT_SETTINGS, enabledStores: ['gsmok', 'u-nowa-pl'], sort: 'title', availableFirst: false };

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

async function start(): Promise<void> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  document.body.replaceChildren(...[...doc.body.children].filter((n) => n.tagName !== 'SCRIPT'));
  api = {
    search: vi.fn(async () => 1),
    onStoreUpdate: vi.fn((cb: (u: StoreUpdate) => void) => (push = cb)),
    onStoresChanged: vi.fn((cb: (stores: StoreInfo[]) => void) => (changeStores = cb)),
    getStores: vi.fn(async () => initialStores),
    getSettings: vi.fn(async () => settings),
    setSettings: vi.fn(async (s: Settings) => s),
    getLexicon: vi.fn(async () => ({ synonyms: [], variants: [] })),
    openStore: vi.fn(async () => undefined),
    clearSession: vi.fn(async () => undefined),
    openLexiconFile: vi.fn(async () => undefined),
    addStore: vi.fn(async () => undefined),
    reteachStore: vi.fn(async () => undefined),
    removeStore: vi.fn(async () => undefined),
  };
  (window as unknown as { api: unknown }).api = api;
  vi.resetModules();
  await import('../../src/renderer/app');
  await flush();
}

async function searchFor(query: string, products: Product[]): Promise<void> {
  $<HTMLInputElement>('#query').value = query;
  $<HTMLFormElement>('#search-form').requestSubmit();
  await flush();
  push({ searchId: 1, storeId: 'gsmok', status: { kind: 'ok', count: products.length, guest: false }, products });
}

const pressed = () => document.querySelectorAll('#filters [aria-pressed="true"]').length;

describe('main window', () => {
  beforeEach(start);

  it('shows the remembered sort order and "available first"', () => {
    expect($<HTMLSelectElement>('#sort').value).toBe('title');
    expect($<HTMLInputElement>('#available-first').checked).toBe(false);
  });

  it('remembers a changed sort order and "available first"', async () => {
    const sort = $<HTMLSelectElement>('#sort');
    sort.value = 'price-desc';
    sort.dispatchEvent(new Event('change'));
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith({ ...settings, sort: 'price-desc', availableFirst: false });

    $<HTMLInputElement>('#available-first').click();
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith({ ...settings, sort: 'price-desc', availableFirst: true });
  });

  it('filters the results by a pressed toggle', async () => {
    await searchFor('lcd', [product(), product({ title: 'LCD iPhone 13 biały' })]);
    expect(document.querySelectorAll('tr.result').length).toBe(2);
    $('#filters button[data-color=czarny]').click();
    expect(document.querySelectorAll('tr.result').length).toBe(1);
    expect(document.querySelector('.filtered-note')?.textContent).toContain('Filtry ukrywają 1');
  });

  it('clears the filters from the note under the results', async () => {
    await searchFor('lcd', [product()]);
    $('#filters button[data-quality=oryginal]').click();
    expect(document.querySelectorAll('tr.result').length).toBe(0);
    $('#results button.clear-filters').click();
    expect(document.querySelectorAll('tr.result').length).toBe(1);
    expect(pressed()).toBe(0);
  });

  it('keeps typed text in the search-in-results field while filtering', async () => {
    await searchFor('lcd', [product(), product({ title: 'LCD iPhone 13 biały' })]);
    const field = $<HTMLInputElement>('#filters input[name=text]');
    field.focus();
    field.value = 'czar ';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    expect($<HTMLInputElement>('#filters input[name=text]').value).toBe('czar ');
    expect(document.activeElement).toBe($('#filters input[name=text]'));
    expect(document.querySelectorAll('tr.result').length).toBe(1);
  });

  it('starts every new search without filters', async () => {
    await searchFor('lcd', [product()]);
    $('#filters button[data-quality=zamiennik]').click();
    $<HTMLInputElement>('#filters input[name=text]').value = 'xyz';
    await searchFor('iphone', [product()]);
    expect(pressed()).toBe(0);
    expect($<HTMLInputElement>('#filters input[name=text]').value).toBe('');
    expect(document.querySelectorAll('tr.result').length).toBe(1);
  });

  it('opens the store once when the thumbnail cell is clicked', async () => {
    await searchFor('lcd', [product({ imageUrl: 'thumb://t/abc' })]);
    $('td.thumb').click();
    expect(api.openStore).toHaveBeenCalledTimes(1);
    expect(api.openStore).toHaveBeenCalledWith('gsmok', 'https://gsmok.pl/p/1');
  });
});

describe('main window with a store added by the user', () => {
  const own: StoreInfo = { id: 'u-nowa-pl', name: 'Nowa', userAdded: true, currency: 'PLN', supported: false, overridesSupported: false };
  const chips = () => [...document.querySelectorAll<HTMLElement>('#status-bar button.store')];
  const rowStores = () => [...document.querySelectorAll<HTMLElement>('tr.result')].map((tr) => tr.dataset['storeId']);

  beforeEach(async () => {
    initialStores = [{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }, own];
    await start();
    initialStores = [{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }];
  });

  async function searchBoth(): Promise<void> {
    await searchFor('lcd', [product()]);
    push({
      searchId: 1,
      storeId: own.id,
      status: { kind: 'ok', count: 1, guest: true },
      products: [product({ storeId: own.id, title: 'LCD iPhone 13 biały', url: 'https://nowa.pl/p/1' })],
    });
  }

  it('shows the own-store marker in the store bar and on its rows', async () => {
    await searchBoth();
    expect(chips().map((c) => c.querySelector('.own-store')?.textContent ?? null)).toEqual([null, 'własna']);
    const ownRow = document.querySelector('tr.result[data-store-id="u-nowa-pl"] td.store');
    expect(ownRow?.querySelector('.own-store')?.textContent).toBe('własna');
  });

  it('drops a removed store from the bar together with its status and rows', async () => {
    await searchBoth();
    expect(rowStores().sort()).toEqual(['gsmok', 'u-nowa-pl']);

    changeStores([{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }]);
    expect(chips().map((c) => c.dataset['storeId'])).toEqual(['gsmok']);
    expect(chips()[0]?.dataset['status']).toBe('ok');
    expect(rowStores()).toEqual(['gsmok']);

    // A late answer from the removed store does not bring it back.
    push({ searchId: 1, storeId: own.id, status: { kind: 'ok', count: 1, guest: true }, products: [product({ storeId: own.id })] });
    expect(chips().map((c) => c.dataset['storeId'])).toEqual(['gsmok']);
    expect(rowStores()).toEqual(['gsmok']);
  });

  it('shows a newly added store in the bar without a status until the next search', async () => {
    await searchBoth();
    const added: StoreInfo = { id: 'u-inna-pl', name: 'Inna', userAdded: true, currency: 'PLN', supported: false, overridesSupported: false };
    changeStores([{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }, own, added]);
    expect(chips().map((c) => c.dataset['storeId'])).toEqual(['gsmok', 'u-nowa-pl', 'u-inna-pl']);
    expect(chips().map((c) => c.dataset['status'])).toEqual(['ok', 'ok', 'idle']);
    expect(rowStores().sort()).toEqual(['gsmok', 'u-nowa-pl']);
  });
});

describe('settings panel store management', () => {
  const own: StoreInfo = { id: 'u-nowa-pl', name: 'Nowa', userAdded: true, currency: 'PLN', supported: false, overridesSupported: false };
  const openSettings = () => $('#settings-toggle').click();

  beforeEach(async () => {
    initialStores = [{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }, own];
    await start();
    initialStores = [{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }];
    openSettings();
  });

  it('adds a store from the settings panel', () => {
    $('#settings button.add-store').click();
    expect(api.addStore).toHaveBeenCalledTimes(1);
  });

  it('re-teaches the clicked own store', () => {
    $('#settings button.reteach-store[data-store-id="u-nowa-pl"]').click();
    expect(api.reteachStore).toHaveBeenCalledWith('u-nowa-pl');
    expect(api.removeStore).not.toHaveBeenCalled();
  });

  it('asks to remove the clicked own store', () => {
    $('#settings button.remove-store[data-store-id="u-nowa-pl"]').click();
    expect(api.removeStore).toHaveBeenCalledWith('u-nowa-pl');
    expect(api.reteachStore).not.toHaveBeenCalled();
  });

  it('does not save settings when a store button is clicked', async () => {
    $('#settings button.remove-store').click();
    await flush();
    expect(api.setSettings).not.toHaveBeenCalled();
  });

  it('forgets a removed store in the selection, so later saves do not carry it', async () => {
    changeStores([{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }]);
    const sort = $<HTMLSelectElement>('#sort');
    sort.value = 'price-desc';
    sort.dispatchEvent(new Event('change'));
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'price-desc', enabledStores: ['gsmok'] }));
  });

  it('selects a store the user has just added, as the main process does', async () => {
    const added: StoreInfo = { id: 'u-inna-pl', name: 'Inna', userAdded: true, currency: 'PLN', supported: false, overridesSupported: false };
    changeStores([{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }, own, added]);
    expect($<HTMLInputElement>('#settings input[name=store][value="u-inna-pl"]').checked).toBe(true);
    const sort = $<HTMLSelectElement>('#sort');
    sort.value = 'price-desc';
    sort.dispatchEvent(new Event('change'));
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ enabledStores: ['gsmok', 'u-nowa-pl', 'u-inna-pl'] }));
  });

  it('redraws the open panel when the store list changes', () => {
    changeStores([{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }, { id: 'u-inna-pl', name: 'Inna', userAdded: true, currency: 'PLN', supported: false, overridesSupported: false }]);
    const ids = [...document.querySelectorAll<HTMLElement>('#settings button.remove-store')].map((b) => b.dataset['storeId']);
    expect(ids).toEqual(['u-inna-pl']);
  });
});

describe('main window and the selection of stores', () => {
  const own: StoreInfo = { id: 'u-nowa-pl', name: 'Nowa', userAdded: true, currency: 'PLN', supported: false, overridesSupported: false };
  const gsmok: StoreInfo = { id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false };
  const chips = () => [...document.querySelectorAll<HTMLElement>('#status-bar button.store')].map((c) => c.dataset['storeId']);
  const rowStores = () => [...document.querySelectorAll<HTMLElement>('tr.result')].map((tr) => tr.dataset['storeId']);
  const all = settings;

  async function startWith(enabledStores: string[]): Promise<void> {
    initialStores = [gsmok, own];
    settings = { ...all, enabledStores };
    await start();
    initialStores = [gsmok];
    settings = all;
  }

  it('asks to choose stores when none is selected, and sends no search', async () => {
    await startWith([]);
    expect($('#results .no-stores').textContent).toContain('Wybierz hurtownie, które chcesz przeszukiwać.');
    expect(chips()).toEqual([]);

    $<HTMLInputElement>('#query').value = 'lcd';
    $<HTMLFormElement>('#search-form').requestSubmit();
    await flush();
    expect(api.search).not.toHaveBeenCalled();
    expect($('#results .no-stores')).not.toBeNull();
  });

  it('opens the settings from the request to choose stores', async () => {
    await startWith([]);
    expect($('#settings').hidden).toBe(true);
    $('#results button.choose-stores').click();
    expect($('#settings').hidden).toBe(false);
    expect($('#settings input[name=store]')).not.toBeNull();
    expect($('#results button.choose-stores').textContent).toBe('Wybierz hurtownie');
  });

  it('counts a selected id the program no longer knows as nothing selected', async () => {
    await startWith(['zzz']);
    expect($('#results .no-stores')).not.toBeNull();
  });

  it('shows only the selected stores in the store bar and ignores answers of the others', async () => {
    await startWith(['u-nowa-pl']);
    expect(chips()).toEqual(['u-nowa-pl']);
    expect(document.querySelector('#results .no-stores')).toBeNull();
    await searchFor('lcd', [product()]);
    expect(chips()).toEqual(['u-nowa-pl']);
    expect(rowStores()).toEqual([]);
  });

  it('drops a store unticked in the settings at once: rows, chip, shipping fields, and late answers', async () => {
    await startWith(['gsmok', 'u-nowa-pl']);
    await searchFor('lcd', [product()]);
    push({ searchId: 1, storeId: own.id, status: { kind: 'searching' }, products: [] });
    $('#settings-toggle').click();
    expect($('#settings .store-count').textContent).toBe('wybrano 2 z 2');

    const tick = $<HTMLInputElement>('#settings input[name=store][value="gsmok"]');
    tick.focus();
    tick.click();
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ enabledStores: ['u-nowa-pl'] }));
    expect(chips()).toEqual(['u-nowa-pl']);
    expect(rowStores()).toEqual([]);
    expect($('#settings .store-count').textContent).toBe('wybrano 1 z 2');
    expect(document.querySelector('#settings input[name=shipCost][data-ship-store="gsmok"]')).toBeNull();
    expect(document.activeElement).toBe($('#settings input[name=store][value="gsmok"]'));

    push({ searchId: 1, storeId: 'gsmok', status: { kind: 'ok', count: 1, guest: false }, products: [product()] });
    expect(rowStores()).toEqual([]);

    // Ticked again, it waits for the next search without its old status.
    $<HTMLInputElement>('#settings input[name=store][value="gsmok"]').click();
    await flush();
    expect(chips()).toEqual(['gsmok', 'u-nowa-pl']);
    expect(document.querySelector<HTMLElement>('#status-bar button.store[data-store-id="gsmok"]')?.dataset['status']).toBe('idle');
  });

  it('asks to choose stores again once the last one is unticked', async () => {
    await startWith(['gsmok']);
    await searchFor('lcd', [product()]);
    $('#settings-toggle').click();
    $<HTMLInputElement>('#settings input[name=store][value="gsmok"]').click();
    await flush();
    expect($('#results .no-stores')).not.toBeNull();
    expect(rowStores()).toEqual([]);
  });

  it('does not redraw the panel for other fields, so typing is not interrupted', async () => {
    await startWith(['gsmok']);
    $('#settings-toggle').click();
    const cost = $<HTMLInputElement>('#settings input[name=shipCost][data-ship-store="gsmok"]');
    cost.value = '12';
    cost.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect($('#settings input[name=shipCost][data-ship-store="gsmok"]')).toBe(cost);
  });
});
