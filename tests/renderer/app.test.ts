// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api, StoreInfo, UpdateState } from '../../src/shared/api';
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

/** The id of the newest search: like the main process, the stub gives every real search a new one. */
let searchId = 0;
let push: (u: StoreUpdate) => void;
let changeStores: (stores: StoreInfo[]) => void;
let api: { [K in keyof Api]: ReturnType<typeof vi.fn> };
let initialStores: StoreInfo[] = [{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }];
let settings: Settings = { ...DEFAULT_SETTINGS, enabledStores: ['gsmok', 'u-nowa-pl'], sort: 'title', startDone: true, countNoticeSeen: true };

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

async function start(delayed: Partial<Api> = {}): Promise<void> {
  searchId = 0;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  document.body.replaceChildren(...[...doc.body.children].filter((n) => n.tagName !== 'SCRIPT'));
  api = {
    search: vi.fn(async () => ++searchId),
    onStoreUpdate: vi.fn((cb: (u: StoreUpdate) => void) => (push = cb)),
    onStoresChanged: vi.fn((cb: (stores: StoreInfo[]) => void) => (changeStores = cb)),
    getStores: vi.fn(async () => initialStores),
    getSettings: vi.fn(async () => settings),
    setSettings: vi.fn(async (s: Settings) => s),
    getLexicon: vi.fn(async () => ({ synonyms: [], variants: [] })),
    openStore: vi.fn(async () => undefined),
    loginStore: vi.fn(async () => undefined),
    logOut: vi.fn(async () => undefined),
    setLexicon: vi.fn(async (l) => l),
    resetLexicon: vi.fn(async () => ({ synonyms: [], variants: [] })),
    addStore: vi.fn(async () => undefined),
    reteachStore: vi.fn(async () => undefined),
    removeStore: vi.fn(async () => undefined),
    getAppInfo: vi.fn(async () => ({ version: '1.0.0', update: { kind: 'idle' } })),
    onUpdateState: vi.fn(),
    checkUpdates: vi.fn(async () => undefined),
    restartToUpdate: vi.fn(async () => undefined),
    openRelease: vi.fn(async () => undefined),
    lastDiagnostics: vi.fn(async () => null),
    sendReport: vi.fn(async () => 'sent'),
    countDiagnostics: vi.fn(async () => 0),
    clearDiagnostics: vi.fn(async () => 0),
  };
  Object.assign(api, delayed);
  (window as unknown as { api: unknown }).api = api;
  vi.resetModules();
  await import('../../src/renderer/app');
  await flush();
}

async function searchFor(query: string, products: Product[]): Promise<void> {
  $<HTMLInputElement>('#query').value = query;
  $<HTMLFormElement>('#search-form').requestSubmit();
  await flush();
  push({ searchId, storeId: 'gsmok', status: { kind: 'ok', count: products.length, guest: false }, products });
}

const pressed = () => document.querySelectorAll('#filters [aria-pressed="true"]').length;

describe('main window', () => {
  beforeEach(() => start());

  it('shows the remembered sort order', () => {
    expect($<HTMLSelectElement>('#sort').value).toBe('title');
  });

  it('remembers a changed sort order', async () => {
    const sort = $<HTMLSelectElement>('#sort');
    sort.value = 'price-desc';
    sort.dispatchEvent(new Event('change'));
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith({ ...settings, sort: 'price-desc' });
  });

  it('shows in the header how many stores answered, and a dash before the first search', async () => {
    expect($('#answered').textContent).toBe('—');
    $<HTMLInputElement>('#query').value = 'lcd';
    $<HTMLFormElement>('#search-form').requestSubmit();
    await flush();
    push({ searchId, storeId: 'gsmok', status: { kind: 'searching' }, products: [] });
    expect($('#answered').textContent).toBe('0 z 1');
    push({ searchId, storeId: 'gsmok', status: { kind: 'ok', count: 1, guest: false }, products: [product()] });
    expect($('#answered').textContent).toBe('1 z 1');
    expect(document.querySelector('#stores h2.stores-title')?.textContent).toBe('Twoje hurtownie');
  });

  it('marks the offers of a favourite store in place, saves the choice and takes it back', async () => {
    await searchFor('lcd', [product()]);
    push({ searchId, storeId: 'u-nowa-pl', status: { kind: 'ok', count: 1, guest: false }, products: [product({ storeId: 'u-nowa-pl', title: 'LCD iPhone 13 biały' })] });
    const star = () => $('#stores button.store-favorite[data-store-id="gsmok"]');
    const order = () => [...document.querySelectorAll<HTMLElement>('table.sheet:not(.ghost) tr.result')].map((tr) => tr.dataset['storeId']);
    const marked = () => [...document.querySelectorAll<HTMLElement>('table.sheet:not(.ghost) tr.favorite')].map((tr) => tr.dataset['storeId']);
    const before = order();
    expect(marked()).toEqual([]);
    star().focus();
    star().click();
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith({ ...settings, favoriteStores: ['gsmok'] });
    expect([marked(), order()]).toEqual([['gsmok'], before]);
    expect(star().getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(star());
    star().click();
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith({ ...settings, favoriteStores: [] });
    expect(marked()).toEqual([]);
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
    $('#filters button[data-color=czarny]').click();
    $<HTMLInputElement>('#filters input[name=text]').value = 'xyz';
    $('#filters input[name=text]').dispatchEvent(new Event('input', { bubbles: true }));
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
    $('#filters button[data-color=czarny]').click();
    $<HTMLInputElement>('#filters input[name=text]').value = 'xyz';
    await searchFor('iphone', [product()]);
    expect(pressed()).toBe(0);
    expect($<HTMLInputElement>('#filters input[name=text]').value).toBe('');
    expect(document.querySelectorAll('tr.result').length).toBe(1);
  });

  it('turns "tylko pasujące" back on for every new search', async () => {
    await searchFor('lcd', [product(), product({ title: 'Bateria iPhone 13', url: 'https://gsmok.pl/p/2' })]);
    expect(document.querySelectorAll('tr.result').length).toBe(1);
    $('#results button.show-hidden').click();
    expect($<HTMLInputElement>('#only-matching').checked).toBe(false);
    expect(document.querySelectorAll('tr.result').length).toBe(2);
    await searchFor('lcd', [product(), product({ title: 'Bateria iPhone 13', url: 'https://gsmok.pl/p/2' })]);
    expect($<HTMLInputElement>('#only-matching').checked).toBe(true);
    expect(document.querySelectorAll('tr.result').length).toBe(1);
  });

  it('opens the offer once from its title button, the keyboard handle of the row', async () => {
    await searchFor('lcd', [product()]);
    const offer = $<HTMLButtonElement>('tr.result td.title button.offer');
    expect(offer.type).toBe('button');
    // Enter and Space on a focused button arrive as a click.
    offer.click();
    expect(api.openStore).toHaveBeenCalledTimes(1);
    expect(api.openStore).toHaveBeenCalledWith('gsmok', 'https://gsmok.pl/p/1');
  });

  it('opens the store once when the thumbnail cell is clicked', async () => {
    await searchFor('lcd', [product({ imageUrl: 'thumb://t/abc' })]);
    $('td.thumb').click();
    expect(api.openStore).toHaveBeenCalledTimes(1);
    expect(api.openStore).toHaveBeenCalledWith('gsmok', 'https://gsmok.pl/p/1');
  });
});

describe('main window layout', () => {
  const twoOffers = [product(), product({ title: 'LCD iPhone 13 biały', url: 'https://gsmok.pl/p/2', price: { amount: 99, currency: 'PLN', vatMode: 'netto', text: '99,00 zł' } })];
  const head = () => document.querySelector<HTMLElement>('.sec-head');
  const heads = () => [...document.querySelectorAll<HTMLElement>('.sec-head')];

  beforeEach(() => start());

  it("shows the stores in the side column and opens a store's window on click", async () => {
    expect($('#stores').textContent).toContain('GSMOK');
    $('#stores .store-list button.store-open[data-store-id="gsmok"]').click();
    expect(api.openStore).toHaveBeenCalledWith('gsmok');

    await searchFor('lcd', [product()]);
    push({ searchId, storeId: 'gsmok', status: { kind: 'login' }, products: [] });
    $('#stores .notice button.store').click();
    expect(api.openStore).toHaveBeenCalledTimes(2);
    expect(document.getElementById('status-bar')).toBeNull();
  });

  it('collapses and reopens a section on its header, and forgets the choice on a new search', async () => {
    await searchFor('lcd', twoOffers);
    const quality = head()!.parentElement!.dataset['quality'];
    expect(document.querySelectorAll('tr.result').length).toBe(2);

    head()!.focus();
    head()!.click();
    expect(document.querySelectorAll('tr.result').length).toBe(0);
    expect(head()!.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(document.querySelector(`.sec[data-quality="${quality}"] .sec-head`));

    head()!.click();
    expect(document.querySelectorAll('tr.result').length).toBe(2);
    expect(document.activeElement).toBe(document.querySelector(`.sec[data-quality="${quality}"] .sec-head`));

    head()!.click();
    expect(document.querySelectorAll('tr.result').length).toBe(0);
    await searchFor('iphone', twoOffers);
    expect(document.querySelectorAll('tr.result').length).toBe(2);
  });

  it('has no price ruler', async () => {
    await searchFor('lcd', twoOffers);
    expect(document.querySelector('#ruler')).toBeNull();
  });

  it('explains "≈" in the summary only while a shown price is converted', async () => {
    // The stores give netto and the comparison is brutto: every price is converted.
    await searchFor('lcd', twoOffers);
    expect($('#summary').textContent).toBe('2 oferty · ceny brutto · ≈ przeliczone z netto · najtańsza w sekcji');
    $<HTMLInputElement>('#settings-link').click();
    $<HTMLInputElement>('#settings input[name=compareVat][value=netto]').click();
    await flush();
    $('#settings .close-settings').click();
    expect($('#summary').textContent).toBe('2 oferty · ceny netto · najtańsza w sekcji');
  });

  it('summarises the offer count and VAT mode', async () => {
    expect($('#summary').textContent).toBe('');
    await searchFor('lcd', [product()]);
    expect($('#summary').textContent).toBe('1 oferta · ceny brutto · ≈ przeliczone z netto · najtańsza w sekcji');
    push({ searchId, storeId: 'gsmok', status: { kind: 'ok', count: 2, guest: false }, products: twoOffers });
    expect($('#summary').textContent).toBe('2 oferty · ceny brutto · ≈ przeliczone z netto · najtańsza w sekcji');
  });

  it('opens settings in place of the results and brings them back on Escape', async () => {
    await searchFor('lcd', twoOffers);
    const field = $<HTMLInputElement>('#query');
    $('#settings-link').click();
    expect($('#settings').hidden).toBe(false);
    expect([$('#toolbar').hidden, $('#results').hidden]).toEqual([true, true]);
    expect($('#settings').querySelector('button')?.className).toBe('close-settings');

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect($('#settings').hidden).toBe(true);
    expect([$('#toolbar').hidden, $('#results').hidden]).toEqual([false, false]);
    expect(document.activeElement).toBe(field);

    // Escape changes nothing while the panel is closed; the other openers and closers work too.
    field.value = 'typed';
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect($('#settings').hidden).toBe(true);
    expect(field.value).toBe('typed');
    $('#settings-link').click();
    expect($('#settings').hidden).toBe(false);
    $('#settings button.close-settings').click();
    expect($('#settings').hidden).toBe(true);
    $('#settings-link').click();
    $('#settings-link').click();
    expect($('#results').hidden).toBe(false);
  });

  it('keeps the settings panel as typed while a store update arrives', async () => {
    await searchFor('lcd', [product()]);
    $('#settings-link').click();
    const timeout = $<HTMLInputElement>('#settings input[name=timeout]');
    timeout.value = '33';
    push({ searchId, storeId: 'gsmok', status: { kind: 'ok', count: 2, guest: false }, products: twoOffers });
    expect($('#settings input[name=timeout]')).toBe(timeout);
    expect(timeout.value).toBe('33');
    expect($('#settings').hidden).toBe(false);
    expect([$('#toolbar').hidden, $('#results').hidden]).toEqual([true, true]);

    $('#settings button.close-settings').click();
    expect(document.querySelectorAll('#results tr.result').length).toBe(2);
  });

  it('moves focus to the way back when settings open, and keeps the toggles in step', () => {
    expect(document.querySelector('#settings-toggle')).toBeNull();
    const toggles = ['#settings-link'].map((id) => $(id));
    expect(toggles.map((t) => t.getAttribute('aria-controls'))).toEqual(['settings']);
    expect(toggles.map((t) => t.getAttribute('aria-expanded'))).toEqual(['false']);
    $('#settings-link').click();
    expect(document.activeElement).toBe($('#settings button.close-settings'));
    expect(toggles.map((t) => t.getAttribute('aria-expanded'))).toEqual(['true']);
    $('#settings-link').click();
    expect(toggles.map((t) => t.getAttribute('aria-expanded'))).toEqual(['false']);
  });

  it('closes the settings when a search is submitted', async () => {
    $('#settings-link').click();
    await searchFor('lcd', [product()]);
    expect($('#settings').hidden).toBe(true);
    expect($('#results').hidden).toBe(false);
    expect(document.querySelectorAll('tr.result').length).toBe(1);
  });

  it('shows the toolbar only when there are results to narrow', async () => {
    expect($('#toolbar').hidden).toBe(true);
    await searchFor('lcd', [product()]);
    expect($('#toolbar').hidden).toBe(false);
  });

  it('keeps the toolbar hidden while settings are open after a search, and brings it back with the results', async () => {
    await searchFor('lcd', [product()]);
    $('#settings-link').click();
    expect($('#toolbar').hidden).toBe(true);
    push({ searchId, storeId: 'gsmok', status: { kind: 'ok', count: 2, guest: false }, products: [product(), product({ title: 'LCD iPhone 13 biały' })] });
    expect($('#toolbar').hidden).toBe(true);
    $('#settings .close-settings').click();
    expect($('#toolbar').hidden).toBe(false);
  });

  it('keeps the toolbar hidden when settings are closed before any search', () => {
    $('#settings-link').click();
    $('#settings .close-settings').click();
    expect($('#toolbar').hidden).toBe(true);
  });

  it('shows no summary while no store is selected', async () => {
    await searchFor('lcd', [product()]);
    expect($('#summary').textContent).not.toBe('');
    // The query stays, but the last store is unticked.
    $('#settings-link').click();
    $<HTMLInputElement>('#settings input[name=store][value="gsmok"]').click();
    await flush();
    expect($('#results .start-picker')).not.toBeNull();
    expect($('#summary').textContent).toBe('');
  });

  it('keeps the keyboard on the same offer when a store update redraws the list', async () => {
    const second = product({ title: 'LCD iPhone 13 biały', url: 'https://gsmok.pl/p/2' });
    await searchFor('lcd', [product(), second]);
    const offerOf = (url: string) =>
      [...document.querySelectorAll<HTMLElement>('tr.result')].find((tr) => tr.dataset['url'] === url)!.querySelector<HTMLElement>('button.offer')!;
    const before = offerOf('https://gsmok.pl/p/2');
    before.focus();
    push({ searchId, storeId: 'gsmok', status: { kind: 'ok', count: 3, guest: false }, products: [product({ title: 'LCD iPhone 13 zielony', url: 'https://gsmok.pl/p/3' }), product(), second] });
    expect(document.activeElement).toBe(offerOf('https://gsmok.pl/p/2'));
    // An offer that did not change keeps its row, so the button is the one that was focused.
    expect(document.activeElement).toBe(before);
  });

  it('keeps the keyboard on a store button and on a notice action across a redraw', async () => {
    await searchFor('lcd', [product()]);
    const inList = () => $<HTMLElement>('#stores .store-list button.store[data-store-id="gsmok"]');
    inList().focus();
    push({ searchId, storeId: 'gsmok', status: { kind: 'ok', count: 1, guest: true }, products: [product()] });
    expect(document.activeElement).toBe(inList());

    const inSlip = () => $<HTMLElement>('#stores .notices button.store[data-store-id="gsmok"]');
    inSlip().focus();
    push({ searchId, storeId: 'gsmok', status: { kind: 'ok', count: 1, guest: true }, products: [product()] });
    expect(document.activeElement).toBe(inSlip());
  });

  it('leaves focus alone when it is not on something redrawn', async () => {
    await searchFor('lcd', [product()]);
    $('#query').focus();
    push({ searchId, storeId: 'gsmok', status: { kind: 'ok', count: 1, guest: false }, products: [product()] });
    expect(document.activeElement).toBe($('#query'));
  });

  it('says no store found anything once all answered with nothing', async () => {
    await searchFor('lcd', []);
    push({ searchId, storeId: 'gsmok', status: { kind: 'empty' }, products: [] });
    expect($('#results .empty-note').textContent).toBe('Żadna hurtownia nie znalazła nic dla „lcd”.');
  });

  it('does not say it while a store is still searching', async () => {
    await searchFor('lcd', []);
    push({ searchId, storeId: 'gsmok', status: { kind: 'searching' }, products: [] });
    expect(document.querySelector('.empty-note')).toBeNull();
  });

  it('does not say nothing was found when "tylko pasujące" hides everything', async () => {
    await searchFor('lcd', [product({ title: 'Etui na telefon' })]);
    push({ searchId, storeId: 'gsmok', status: { kind: 'ok', count: 1, guest: false }, products: [product({ title: 'Etui na telefon' })] });
    expect(document.querySelector('.hidden-note')).not.toBeNull();
    expect(document.querySelector('.empty-note')).toBeNull();
  });
});

describe('the note under an empty result with two stores', () => {
  const two: StoreInfo[] = [
    { id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false },
    { id: 'ccs', name: 'CCS', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false },
  ];
  const answer = (storeId: string, status: StoreUpdate['status']) => push({ searchId, storeId, status, products: [] });

  beforeEach(async () => {
    const before = settings;
    initialStores = two;
    settings = { ...settings, enabledStores: ['gsmok', 'ccs'] };
    await start();
    initialStores = [two[0]!];
    settings = before;
    await searchFor('lcd', []);
  });

  it('speaks for the stores that answered when another one failed', () => {
    answer('gsmok', { kind: 'empty' });
    answer('ccs', { kind: 'timeout' });
    expect($('#results .empty-note').textContent).toBe('Hurtownie, które odpowiedziały, nie znalazły nic dla „lcd”.');
  });

  it('says nothing when no store answered', () => {
    answer('gsmok', { kind: 'login' });
    answer('ccs', { kind: 'timeout' });
    expect(document.querySelector('.empty-note')).toBeNull();
  });

  it('says nothing while one store is still searching', () => {
    answer('gsmok', { kind: 'empty' });
    answer('ccs', { kind: 'searching' });
    expect(document.querySelector('.empty-note')).toBeNull();
  });

  it('does not take an unsure empty result for an answer', () => {
    answer('gsmok', { kind: 'empty' });
    answer('ccs', { kind: 'empty', unsure: true });
    expect($('#results .empty-note').textContent).toBe('Hurtownie, które odpowiedziały, nie znalazły nic dla „lcd”.');
  });

  it('says nothing when every empty result is unsure', () => {
    answer('gsmok', { kind: 'empty', unsure: true });
    answer('ccs', { kind: 'empty', unsure: true });
    expect(document.querySelector('.empty-note')).toBeNull();
  });

  it('says all of them found nothing only when every store answered', () => {
    answer('gsmok', { kind: 'empty' });
    answer('ccs', { kind: 'empty' });
    expect($('#results .empty-note').textContent).toBe('Żadna hurtownia nie znalazła nic dla „lcd”.');
  });
});

describe('main window with a store added by the user', () => {
  const own: StoreInfo = { id: 'u-nowa-pl', name: 'Nowa', userAdded: true, currency: 'PLN', supported: false, overridesSupported: false };
  const chips = () => [...document.querySelectorAll<HTMLElement>('#stores ul.store-list button.store')];
  const rowStores = () => [...document.querySelectorAll<HTMLElement>('tr.result')].map((tr) => tr.dataset['storeId']);

  beforeEach(async () => {
    initialStores = [{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }, own];
    await start();
    initialStores = [{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }];
  });

  async function searchBoth(): Promise<void> {
    await searchFor('lcd', [product()]);
    push({
      searchId,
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

  const filterOf = (id: string) => $<HTMLButtonElement>(`#stores .store-list button.store-filter[data-store-id="${id}"]`);
  const note = () => document.querySelector<HTMLElement>('#results p.store-filter-note');

  it('narrows the results to the clicked store and back', async () => {
    await searchBoth();
    filterOf('u-nowa-pl').click();
    expect(rowStores()).toEqual(['u-nowa-pl']);
    expect(filterOf('u-nowa-pl').getAttribute('aria-pressed')).toBe('true');
    expect(note()?.textContent).toBe('Tylko Nowa — pokaż wszystkie');
    expect(note()?.querySelector('button.show-all-stores')?.textContent).toBe('pokaż wszystkie');
    expect(api.openStore).not.toHaveBeenCalled();
    expect($('#summary').textContent).toContain('1 oferta');

    // The same store again takes the filter off; so does the note's button.
    filterOf('u-nowa-pl').click();
    expect(rowStores().sort()).toEqual(['gsmok', 'u-nowa-pl']);
    expect(note()).toBeNull();
    filterOf('gsmok').click();
    expect(rowStores()).toEqual(['gsmok']);
    $('#results button.show-all-stores').click();
    expect(rowStores().sort()).toEqual(['gsmok', 'u-nowa-pl']);
  });

  it('moves the filter to another store on its click', async () => {
    await searchBoth();
    filterOf('gsmok').click();
    filterOf('u-nowa-pl').click();
    expect(rowStores()).toEqual(['u-nowa-pl']);
    expect(filterOf('gsmok').getAttribute('aria-pressed')).toBe('false');
  });

  it('starts a new search without the store filter', async () => {
    await searchBoth();
    filterOf('u-nowa-pl').click();
    await searchBoth();
    expect(rowStores().sort()).toEqual(['gsmok', 'u-nowa-pl']);
    expect(note()).toBeNull();
  });

  it('drops the filter when its store no longer has results', async () => {
    await searchBoth();
    filterOf('u-nowa-pl').click();
    push({ searchId, storeId: own.id, status: { kind: 'login' }, products: [] });
    expect(rowStores()).toEqual(['gsmok']);
    expect(note()).toBeNull();
  });

  it('drops the filter when its store is removed', async () => {
    await searchBoth();
    filterOf('u-nowa-pl').click();
    changeStores([{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }]);
    expect(rowStores()).toEqual(['gsmok']);
    expect(note()).toBeNull();
  });

  it("opens the store's window from its own button without narrowing the results", async () => {
    await searchBoth();
    $(`#stores .store-list button.store-open[data-store-id="u-nowa-pl"]`).click();
    expect(api.openStore).toHaveBeenCalledWith('u-nowa-pl');
    expect(rowStores().sort()).toEqual(['gsmok', 'u-nowa-pl']);
  });

  it('keeps the keyboard on the open button across a redraw', async () => {
    await searchBoth();
    const open = () => $<HTMLElement>('#stores .store-list button.store-open[data-store-id="gsmok"]');
    open().focus();
    push({ searchId, storeId: 'gsmok', status: { kind: 'ok', count: 1, guest: false }, products: [product()] });
    expect(document.activeElement).toBe(open());
  });

  it('drops a removed store from the bar together with its status and rows', async () => {
    await searchBoth();
    expect(rowStores().sort()).toEqual(['gsmok', 'u-nowa-pl']);

    changeStores([{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }]);
    expect(chips().map((c) => c.dataset['storeId'])).toEqual(['gsmok']);
    expect(chips()[0]?.dataset['state']).toBe('done');
    expect(rowStores()).toEqual(['gsmok']);

    // A late answer from the removed store does not bring it back.
    push({ searchId, storeId: own.id, status: { kind: 'ok', count: 1, guest: true }, products: [product({ storeId: own.id })] });
    expect(chips().map((c) => c.dataset['storeId'])).toEqual(['gsmok']);
    expect(rowStores()).toEqual(['gsmok']);
  });

  it('shows a newly added store in the bar without a status until the next search', async () => {
    await searchBoth();
    const added: StoreInfo = { id: 'u-inna-pl', name: 'Inna', userAdded: true, currency: 'PLN', supported: false, overridesSupported: false };
    changeStores([{ id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false }, own, added]);
    expect(chips().map((c) => c.dataset['storeId'])).toEqual(['gsmok', 'u-nowa-pl', 'u-inna-pl']);
    expect(chips().map((c) => c.dataset['state'])).toEqual(['done', 'done', 'idle']);
    expect(rowStores().sort()).toEqual(['gsmok', 'u-nowa-pl']);
  });
});

describe('settings panel store management', () => {
  const own: StoreInfo = { id: 'u-nowa-pl', name: 'Nowa', userAdded: true, currency: 'PLN', supported: false, overridesSupported: false };
  const openSettings = () => $('#settings-link').click();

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

  it('asks to log out of the clicked store, or of all of them', () => {
    $('#settings button.log-out[data-store-id="gsmok"]').click();
    $('#settings button.log-out-all').click();
    expect(vi.mocked(api.logOut!).mock.calls).toEqual([['gsmok'], [null]]);
  });

  it('does not save settings when a store button is clicked', async () => {
    for (const name of ['remove-store', 'log-out', 'log-out-all']) $(`#settings button.${name}`).click();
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
  const chips = () => [...document.querySelectorAll<HTMLElement>('#stores ul.store-list button.store')].map((c) => c.dataset['storeId']);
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
    expect($('#results .start-picker h2').textContent).toBe('Wybierz swoje hurtownie');
    expect(chips()).toEqual([]);

    $<HTMLInputElement>('#query').value = 'lcd';
    $<HTMLFormElement>('#search-form').requestSubmit();
    await flush();
    expect(api.search).not.toHaveBeenCalled();
    expect($('#results .start-picker')).not.toBeNull();
    expect($('#toolbar').hidden).toBe(true);
  });

  it('counts a selected id the program no longer knows as nothing selected', async () => {
    await startWith(['zzz']);
    expect($('#results .start-picker')).not.toBeNull();
  });

  it('shows only the selected stores in the store bar and ignores answers of the others', async () => {
    await startWith(['u-nowa-pl']);
    expect(chips()).toEqual(['u-nowa-pl']);
    expect(document.querySelector('#results .start-picker')).toBeNull();
    await searchFor('lcd', [product()]);
    expect(chips()).toEqual(['u-nowa-pl']);
    expect(rowStores()).toEqual([]);
  });

  it('unticks every store with one button, and ticks them all again', async () => {
    await startWith(['gsmok', 'u-nowa-pl']);
    $('#settings-link').click();
    $('#settings .toggle-all-stores').click();
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ enabledStores: [] }));
    expect($('#settings .store-count').textContent).toBe('wybrano 0 z 2');
    expect($('#settings .toggle-all-stores').textContent).toBe('Zaznacz wszystkie');
    $('#settings .toggle-all-stores').click();
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ enabledStores: ['gsmok', 'u-nowa-pl'] }));
    expect(document.activeElement).toBe($('#settings .toggle-all-stores'));
  });

  it('drops a store unticked in the settings at once: rows, chip, shipping fields, and late answers', async () => {
    await startWith(['gsmok', 'u-nowa-pl']);
    await searchFor('lcd', [product()]);
    push({ searchId, storeId: own.id, status: { kind: 'searching' }, products: [] });
    $('#settings-link').click();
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

    push({ searchId, storeId: 'gsmok', status: { kind: 'ok', count: 1, guest: false }, products: [product()] });
    expect(rowStores()).toEqual([]);

    // Ticked again, it waits for the next search without its old status.
    $<HTMLInputElement>('#settings input[name=store][value="gsmok"]').click();
    await flush();
    // Ticked again it has no status yet, so it stands after the store with results.
    expect(chips()).toEqual(['u-nowa-pl', 'gsmok']);
    expect(document.querySelector<HTMLElement>('#stores ul.store-list button.store[data-store-id="gsmok"]')?.dataset['state']).toBe('idle');
  });

  it('asks to choose stores again once the last one is unticked', async () => {
    await startWith(['gsmok']);
    await searchFor('lcd', [product()]);
    $('#settings-link').click();
    $<HTMLInputElement>('#settings input[name=store][value="gsmok"]').click();
    await flush();
    expect($('#results .start-picker')).not.toBeNull();
    expect(rowStores()).toEqual([]);
    // The query is still there, but with no store left the toolbar has nothing to act on.
    $('#settings .close-settings').click();
    expect($('#toolbar').hidden).toBe(true);
  });

  it('does not redraw the panel for other fields, so typing is not interrupted', async () => {
    await startWith(['gsmok']);
    $('#settings-link').click();
    const cost = $<HTMLInputElement>('#settings input[name=shipCost][data-ship-store="gsmok"]');
    cost.value = '12';
    cost.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    expect($('#settings input[name=shipCost][data-ship-store="gsmok"]')).toBe(cost);
  });
});

describe('a store without results in the stores column', () => {
  beforeEach(() => start());

  it('does not narrow the list when its row is clicked', async () => {
    await searchFor('lcd', [product()]);
    push({ searchId, storeId: 'gsmok', status: { kind: 'empty' }, products: [] });
    $('#stores .store-list button.store-filter[data-store-id="gsmok"]').click();
    expect(document.querySelector('.store-filter-note')).toBeNull();
    expect(api.openStore).not.toHaveBeenCalled();
  });
});

describe('size and view of the results', () => {
  const k = () => $('#results').style.getPropertyValue('--k');

  it('starts with the remembered size and view', async () => {
    settings = { ...settings, resultScale: 130, resultView: 'grid' };
    await start();
    expect($<HTMLInputElement>('#scale').value).toBe('130');
    expect(k()).toBe('1.3');
    expect($('#results').dataset['view']).toBe('grid');
    expect($('#view-grid').getAttribute('aria-pressed')).toBe('true');
    expect($('#view-list').getAttribute('aria-pressed')).toBe('false');
    settings = { ...settings, resultScale: 100, resultView: 'list' };
  });

  it('resizes the results while the slider is dragged and remembers the size when it is let go', async () => {
    await start();
    const slider = $<HTMLInputElement>('#scale');
    expect(k()).toBe('1');
    slider.value = '150';
    slider.dispatchEvent(new Event('input'));
    expect(k()).toBe('1.5');
    expect(api.setSettings).not.toHaveBeenCalled();
    slider.dispatchEvent(new Event('change'));
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith({ ...settings, resultScale: 150 });
    // A store answering later does not put the old size back.
    await searchFor('lcd', [product()]);
    expect(k()).toBe('1.5');
  });

  it('puts store and availability under the title when an enlarged list has no room for its columns', async () => {
    await start();
    const results = $('#results');
    const slider = $<HTMLInputElement>('#scale');
    const width = (px: number) => Object.defineProperty(results, 'clientWidth', { configurable: true, value: px });
    const drag = (to: number) => {
      slider.value = String(to);
      slider.dispatchEvent(new Event('input'));
    };
    width(1000);
    drag(100);
    expect(results.hasAttribute('data-stack')).toBe(false);
    drag(110);
    expect(results.hasAttribute('data-stack')).toBe(false);
    drag(120);
    expect(results.hasAttribute('data-stack')).toBe(true);
    // The normal size never stacks, however narrow the window.
    width(600);
    drag(100);
    expect(results.hasAttribute('data-stack')).toBe(false);
    width(1000);
    drag(160);
    width(1900);
    window.dispatchEvent(new Event('resize'));
    expect(results.hasAttribute('data-stack')).toBe(false);
  });

  it('measures where the offers are before the view changes, so they slide from their old places', async () => {
    await start();
    await searchFor('lcd', [product()]);
    const views: (string | undefined)[] = [];
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => {
      views.push($('#results').dataset['view']);
      return new DOMRect();
    });
    // motion.ts measures only where the browser can animate; jsdom cannot.
    Element.prototype.animate = vi.fn();
    try {
      $('#view-grid').click();
    } finally {
      rect.mockRestore();
      delete (Element.prototype as { animate?: unknown }).animate;
    }
    expect(views[0]).toBe('list');
    expect(views.at(-1)).toBe('grid');
  });

  it('switches between list and grid and remembers the choice', async () => {
    await start();
    await searchFor('lcd', [product()]);
    expect($('#results').dataset['view']).toBe('list');
    $('#view-grid').click();
    await flush();
    expect($('#results').dataset['view']).toBe('grid');
    expect($('#view-grid').getAttribute('aria-pressed')).toBe('true');
    expect(api.setSettings).toHaveBeenLastCalledWith({ ...settings, resultView: 'grid' });
    // The offers are the same rows, laid out differently.
    expect(document.querySelectorAll('#results tr.result')).toHaveLength(1);
    $('#view-list').click();
    await flush();
    expect($('#results').dataset['view']).toBe('list');
    expect(api.setSettings).toHaveBeenLastCalledWith({ ...settings, resultView: 'list' });
  });
});

describe('filtering on our side', () => {
  beforeEach(() => start());
  const gone = product({ title: 'LCD iPhone 13 biały', url: 'https://gsmok.pl/p/2', inStock: false, availabilityText: 'Brak' });
  const other = product({ title: 'Bateria iPhone 13', url: 'https://gsmok.pl/p/3' });
  const rows = () => document.querySelectorAll('tr.result').length;

  it('hides unavailable offers, shows them on demand and hides them again in the next search', async () => {
    await searchFor('lcd', [product(), gone]);
    expect(rows()).toBe(1);
    expect($('.unavailable-note').textContent).toContain('Ukryto 1 niedostępnych');
    $('#results button.show-unavailable').click();
    expect(rows()).toBe(2);
    expect($<HTMLInputElement>('#only-available').checked).toBe(false);
    expect(api.setSettings).not.toHaveBeenCalled();
    await searchFor('lcd iphone', [product(), gone]);
    expect($<HTMLInputElement>('#only-available').checked).toBe(true);
    expect(rows()).toBe(1);
  });
  it('remembers "tylko pasujące" the user unticks, but not "pokaż" under the results', async () => {
    await searchFor('lcd', [product(), other]);
    $('#results button.show-hidden').click();
    await flush();
    expect(api.setSettings).not.toHaveBeenCalled();
    await searchFor('lcd', [product(), other]);
    $<HTMLInputElement>('#only-matching').click();
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith({ ...settings, onlyMatching: false });
    await searchFor('lcd', [product(), other]);
    expect($<HTMLInputElement>('#only-matching').checked).toBe(false);
    expect(rows()).toBe(2);
  });
  it('starts with every choice about the list as it was saved', async () => {
    const saved: Settings = { ...settings, sort: 'price-desc', resultScale: 130, resultView: 'grid', onlyMatching: false, onlyAvailable: false };
    await start({ getSettings: async () => saved });
    expect([$<HTMLSelectElement>('#sort').value, $<HTMLInputElement>('#scale').value, $('#view-grid').getAttribute('aria-pressed')]).toEqual(['price-desc', '130', 'true']);
    expect([$<HTMLInputElement>('#only-matching').checked, $<HTMLInputElement>('#only-available').checked]).toEqual([false, false]);
    await searchFor('lcd', [product(), gone, other]);
    expect(rows()).toBe(3);
  });
  it('remembers the box the user unticks', async () => {
    await searchFor('lcd', [product(), gone]);
    $<HTMLInputElement>('#only-available').click();
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith({ ...settings, onlyAvailable: false });
    await searchFor('lcd iphone', [product(), gone]);
    expect(rows()).toBe(2);
  });
  it('does not say nothing was found when every offer is unavailable', async () => {
    await searchFor('lcd', [gone]);
    expect(document.querySelector('.empty-note')).toBeNull();
    expect(document.querySelector('.unavailable-note')).not.toBeNull();
  });
  it('shows everything the stores returned once the filtering is switched off in the settings', async () => {
    await searchFor('lcd', [product(), gone, other]);
    expect(rows()).toBe(1);
    $('#settings-link').click();
    $<HTMLInputElement>('#settings input[name=rawResults]').click();
    await flush();
    $('#settings .close-settings').click();
    expect(rows()).toBe(3);
    expect($('#only-matching').closest('label')!.hidden).toBe(true);
    expect($('#only-available').closest('label')!.hidden).toBe(true);
    expect($('#summary').textContent).toContain('bez filtrowania');
  });
  it('saves the switch of the synonyms and folds their editor', async () => {
    $('#settings-link').click();
    $('#settings .settings-tab[data-tab=lexicon]').click();
    $<HTMLInputElement>('#settings input[name=useSynonyms]').click();
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ useSynonyms: false, useVariants: true }));
    expect(document.querySelector('#settings .lex-new')).toBeNull();
    expect((document.activeElement as HTMLInputElement).name).toBe('useSynonyms');
  });
});

describe('onboarding', () => {
  const gsmok: StoreInfo = { id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false };
  const own: StoreInfo = { id: 'u-nowa-pl', name: 'Nowa', userAdded: true, currency: 'PLN', supported: false, overridesSupported: false };
  const before = { settings, initialStores };
  const box = (id: string) => $<HTMLInputElement>(`#results input[name=start-store][value="${id}"]`);
  const chips = () => [...document.querySelectorAll<HTMLElement>('#stores ul.store-list button.store')].map((c) => c.dataset['storeId']);
  const loginRows = () => [...document.querySelectorAll<HTMLElement>('#start-card .start-login')].map((r) => r.dataset['storeId']);
  const answer = (storeId: string, status: StoreUpdate['status'], products: Product[] = []) => push({ searchId, storeId, status, products });

  async function tick(id: string): Promise<void> {
    box(id).click();
    await flush();
  }

  async function submit(query: string): Promise<void> {
    $<HTMLInputElement>('#query').value = query;
    $<HTMLFormElement>('#search-form').requestSubmit();
    await flush();
  }

  beforeEach(async () => {
    initialStores = [gsmok, own];
    settings = { ...before.settings, enabledStores: [], startDone: false };
    await start();
  });
  afterAll(() => ({ settings, initialStores } = before));

  it('keeps the sheet and the focus after a tick, and saves it at once', async () => {
    box('gsmok').focus();
    await tick('gsmok');
    expect(api.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ enabledStores: ['gsmok'], startDone: false }));
    expect(document.activeElement).toBe(box('gsmok'));
    expect(chips()).toEqual(['gsmok']);
  });

  it('keeps both stores ticked before the first save came back', async () => {
    const replies: (() => void)[] = [];
    api.setSettings.mockImplementation((s: Settings) => new Promise((done) => replies.push(() => done({ ...s }))));
    await tick('gsmok');
    await tick(own.id);
    expect(api.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ enabledStores: ['gsmok', own.id] }));
    replies[0]!();
    await flush();
    const sort = $<HTMLSelectElement>('#sort');
    sort.value = 'price-desc';
    sort.dispatchEvent(new Event('change'));
    expect(api.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ sort: 'price-desc', enabledStores: ['gsmok', own.id] }));
    expect([box('gsmok').checked, box(own.id).checked]).toEqual([true, true]);
  });

  it('keeps the end of onboarding when an older save comes back after it', async () => {
    await tick('gsmok');
    await submit('lcd');
    answer('gsmok', { kind: 'login' });
    const replies: (() => void)[] = [];
    api.setSettings.mockImplementation((s: Settings) => new Promise((done) => replies.push(() => done({ ...s }))));
    $('#view-grid').click();
    $('.start-hide').click();
    replies[0]!();
    await flush();
    answer('gsmok', { kind: 'login' });
    expect($('#start-card').hidden).toBe(true);
    expect($('#results').dataset['view']).toBe('grid');
  });

  it('ticks and unticks every store with one button, keeping the sheet', async () => {
    $('.start-all').click();
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ enabledStores: ['gsmok', own.id] }));
    expect($('.start-all').textContent).toBe('Odznacz wszystkie');
    $('.start-all').click();
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ enabledStores: [] }));
    expect($<HTMLButtonElement>('.start-done').disabled).toBe(true);
  });

  it('opens the wizard from the sheet', () => {
    $('.start-add').click();
    expect(api.addStore).toHaveBeenCalledTimes(1);
  });

  it('asks for a store instead of searching in silence, also from open settings', async () => {
    $('#settings-link').click();
    await submit('lcd');
    expect(api.search).not.toHaveBeenCalled();
    expect($('#settings').hidden).toBe(true);
    expect($('.start-lead').textContent).toBe('Zaznacz co najmniej jedną hurtownię.');
    expect(document.activeElement).toBe($('input[name=start-store]'));
    await tick('gsmok');
    expect($('.start-lead').classList.contains('start-ask')).toBe(false);
  });

  it('asks for a store also when the phrase is empty', async () => {
    await submit('');
    expect($('.start-lead').classList.contains('start-ask')).toBe(true);
  });

  it('leaves the open sheet as it is when an empty phrase is submitted with a store ticked', async () => {
    await tick('gsmok');
    await submit('');
    expect(api.search).not.toHaveBeenCalled();
    expect(box('gsmok').checked).toBe(true);
    expect($('.start-lead').classList.contains('start-ask')).toBe(false);
  });

  it('done shows the hint, an example searches', async () => {
    await tick('gsmok');
    $('.start-done').click();
    expect(document.activeElement).toBe($('#query'));
    $('.start-example').click();
    await flush();
    expect(api.search).toHaveBeenCalledWith('lcd iphone 13');
    expect($<HTMLInputElement>('#query').value).toBe('lcd iphone 13');
    expect(document.querySelector('.start-hint')).toBeNull();
  });

  it('done with a phrase typed searches', async () => {
    $<HTMLInputElement>('#query').value = 'bateria';
    await tick('gsmok');
    $('.start-done').click();
    await flush();
    expect(api.search).toHaveBeenCalledWith('bateria');
    expect(document.querySelector('.start-picker')).toBeNull();
  });

  it('shows the card after the first answer, keeps its row through the next search, drops it once logged in', async () => {
    await tick('gsmok');
    await submit('lcd');
    expect($('#start-card').hidden).toBe(true);
    answer('gsmok', { kind: 'ok', count: 1, guest: true }, [product()]);
    expect(document.querySelector('#stores .notices')).toBeNull();
    $('.start-login-open').click();
    expect(api.loginStore).toHaveBeenCalledWith('gsmok');
    expect($('.start-login').textContent).toContain('zaloguj się w jej oknie, potem wyszukaj jeszcze raz');
    await submit('lcd');
    expect($('#start-card').hidden).toBe(false);
    answer('gsmok', { kind: 'ok', count: 1, guest: false }, [product()]);
    expect($('#start-card').hidden).toBe(true);
    expect(api.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ startDone: true }));
  });

  it('hiding the card ends onboarding and gives the login back to the red slip', async () => {
    await tick('gsmok');
    await submit('lcd');
    answer('gsmok', { kind: 'login' });
    $('.start-hide').click();
    await flush();
    expect(api.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ startDone: true }));
    expect($('#start-card').hidden).toBe(true);
    expect($('#stores .notices').textContent).toContain('zaloguj');
    expect(document.activeElement).toBe($('#query'));
  });

  it('a store unticked or removed leaves the card', async () => {
    await tick('gsmok');
    await tick(own.id);
    await submit('lcd');
    answer('gsmok', { kind: 'login' });
    answer(own.id, { kind: 'login' });
    expect(loginRows()).toEqual(['gsmok', own.id]);
    $('#settings-link').click();
    $('#settings input[name=store][value="u-nowa-pl"]').click();
    await flush();
    expect(loginRows()).toEqual(['gsmok']);
    changeStores([own]);
    expect(document.querySelector('.start-login')).toBeNull();
  });

  it('leaves a doubtful price reading in the red slip while the login is on the card', async () => {
    await tick('gsmok');
    await submit('lcd');
    answer('gsmok', { kind: 'ok', count: 1, guest: true, priceDoubt: true }, [product()]);
    expect(loginRows()).toEqual(['gsmok']);
    expect($('#stores .notices').textContent).toContain('odczyt cen niepewny');
    expect($('#stores .notices').textContent).not.toContain('ceny bez logowania');
  });

  it("keeps the focus on the card's buttons through a store update, and survives losing them", async () => {
    await tick('gsmok');
    await tick(own.id);
    await submit('lcd');
    answer('gsmok', { kind: 'login' });
    const login = () => $<HTMLElement>('.start-login-open[data-store-id="gsmok"]');
    login().focus();
    login().click();
    expect(document.activeElement).toBe(login());
    answer(own.id, { kind: 'login' });
    expect(document.activeElement).toBe(login());
    $('.start-hide').focus();
    answer(own.id, { kind: 'login' });
    expect(document.activeElement).toBe($('.start-hide'));
    login().focus();
    answer('gsmok', { kind: 'ok', count: 1, guest: false }, [product()]);
    expect(loginRows()).toEqual([own.id]);
    expect(document.activeElement).toBe($(`.start-login-open[data-store-id="${own.id}"]`));
  });

  it('moves the focus to the row in the place of the one that left, else to the last one', async () => {
    const third: StoreInfo = { ...own, id: 'u-inna-pl', name: 'inna.pl' };
    changeStores([gsmok, own, third]);
    await tick('gsmok');
    await tick(own.id);
    await submit('lcd');
    const login = (id: string) => $<HTMLElement>(`.start-login-open[data-store-id="${id}"]`);
    for (const id of ['gsmok', own.id, third.id]) answer(id, { kind: 'login' });
    login(own.id).focus();
    answer(own.id, { kind: 'ok', count: 1, guest: false });
    expect(document.activeElement).toBe(login(third.id));
    answer(third.id, { kind: 'ok', count: 1, guest: false });
    expect(document.activeElement).toBe(login('gsmok'));
  });

  it('moves the focus to the button that hides the card when no row is left, and to the query when the card goes', async () => {
    const unchecked: StoreInfo = { ...own, loginUnchecked: true };
    changeStores([gsmok, unchecked]);
    await tick('gsmok');
    await tick(own.id);
    await submit('lcd');
    answer('gsmok', { kind: 'login' });
    $('.start-login-open').focus();
    answer('gsmok', { kind: 'ok', count: 1, guest: false }, [product()]);
    expect($('#start-card').hidden).toBe(false);
    expect(document.activeElement).toBe($('.start-hide'));
    changeStores([gsmok]);
    expect($('#start-card').hidden).toBe(true);
    expect(document.activeElement).toBe($('#query'));
  });

  it('does not take the focus when a row leaves while the keyboard is elsewhere', async () => {
    await tick('gsmok');
    await submit('lcd');
    answer('gsmok', { kind: 'login' });
    $('#settings-link').focus();
    answer('gsmok', { kind: 'ok', count: 1, guest: false }, [product()]);
    expect($('#start-card').hidden).toBe(true);
    expect(document.activeElement).toBe($('#settings-link'));
  });

  it('a search submitted before the stores are loaded does not leave the sheet open', async () => {
    let load = (): void => undefined;
    const loading = new Promise<void>((done) => (load = done));
    const saved: Settings = { ...settings, enabledStores: ['gsmok'], startDone: true };
    await start({ getStores: () => loading.then(() => [gsmok, own]), getSettings: () => loading.then(() => saved) });
    await submit('lcd');
    expect(document.querySelector('.start-picker')).toBeNull();
    // Opening and closing the settings that early draws the window too.
    $('#settings-link').click();
    $('#settings-link').click();
    load();
    await flush();
    expect(document.querySelector('.start-picker')).toBeNull();
    expect(chips()).toEqual(['gsmok']);
  });

  it('the first search from open settings goes to the results without the hint in between', async () => {
    $('#settings-link').click();
    $('#settings input[name=store][value="gsmok"]').click();
    await flush();
    const hints: Node[] = [];
    const watch = new MutationObserver((changes) => {
      for (const node of changes.flatMap((c) => [...c.addedNodes])) if (node instanceof HTMLElement && node.matches('.start-hint')) hints.push(node);
    });
    watch.observe($('#results'), { childList: true });
    await submit('lcd');
    watch.disconnect();
    expect(hints).toEqual([]);
    expect(api.search).toHaveBeenCalledWith('lcd');
    expect([$('#settings').hidden, $('#results').hidden, $('#toolbar').hidden]).toEqual([true, false, false]);
    expect($('#settings-link').getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe($('#query'));
  });

  it('a store added by the wizard appears ticked in the open sheet', () => {
    changeStores([gsmok, own, { ...own, id: 'u-inna-pl', name: 'inna.pl' }]);
    expect(box('u-inna-pl').checked).toBe(true);
    expect($('#results .start-picker')).not.toBeNull();
  });

  it('stores ticked in the settings close the sheet', async () => {
    $('#settings-link').click();
    $('#settings input[name=store][value="gsmok"]').click();
    await flush();
    $('#settings .close-settings').click();
    expect(document.querySelector('.start-picker')).toBeNull();
  });

  it('opens the sheet again, without toolbar and summary, once every store is unticked', async () => {
    await tick('gsmok');
    await submit('lcd');
    answer('gsmok', { kind: 'ok', count: 1, guest: true }, [product()]);
    $('#settings-link').click();
    $('#settings input[name=store][value="gsmok"]').click();
    await flush();
    $('#settings .close-settings').click();
    await tick(own.id);
    expect($('#results').children).toHaveLength(1);
    expect($('#results .start-picker')).not.toBeNull();
    expect([$('#toolbar').hidden, $('#summary').textContent]).toEqual([true, '']);
  });

  it('is as before a search, without the hint, when the sheet is done with an empty field after a search', async () => {
    await tick('gsmok');
    await submit('lcd');
    push({ searchId, storeId: 'gsmok', status: { kind: 'ok', count: 1, guest: true }, products: [product()] });
    $('#filters button[data-color=czarny]').click();
    $('#settings-link').click();
    $('#settings .toggle-all-stores').click();
    $('#settings .toggle-all-stores').click();
    $('#settings .close-settings').click();
    $<HTMLInputElement>('#query').value = '';
    await tick('gsmok');
    $('.start-done').click();
    expect([$('#toolbar').hidden, $('#summary').textContent, $('#results').childElementCount]).toEqual([true, '', 0]);
    expect(pressed()).toBe(0);
    expect(document.querySelector('.start-hint')).toBeNull();
  });

  it('keeps "Zaloguj" the same button through an update that changes nothing on the card', async () => {
    await tick('gsmok');
    await tick(own.id);
    await submit('lcd');
    answer('gsmok', { kind: 'login' });
    const button = $('.start-login-open');
    answer(own.id, { kind: 'searching' });
    expect($('.start-login-open')).toBe(button);
    answer(own.id, { kind: 'login' });
    expect(loginRows()).toEqual(['gsmok', own.id]);
  });

  it('someone past onboarding sees neither hint nor card', async () => {
    settings = { ...settings, enabledStores: ['gsmok'], startDone: true };
    await start();
    expect(document.querySelector('.start-hint')).toBeNull();
    await searchFor('lcd', []);
    answer('gsmok', { kind: 'login' });
    expect($('#start-card').hidden).toBe(true);
  });
});

describe('a search the main process takes for a repeat of the running one', () => {
  const ccs: StoreInfo = { id: 'ccs', name: 'CCS', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false };
  const before = { settings, initialStores };
  const white = product({ title: 'LCD iPhone 13 biały', url: 'https://gsmok.pl/p/2' });
  const rows = () => document.querySelectorAll('tr.result').length;
  const submit = (query = 'lcd') => {
    $<HTMLInputElement>('#query').value = query;
    $<HTMLFormElement>('#search-form').requestSubmit();
  };
  const repeat = async () => {
    api.search.mockResolvedValueOnce(searchId);
    submit();
    await flush();
  };
  const ccsAnswers = () => push({ searchId, storeId: 'ccs', status: { kind: 'ok', count: 1, guest: false }, products: [product({ storeId: 'ccs', url: 'https://ccs.pl/1' })] });

  beforeEach(async () => {
    initialStores = [...before.initialStores, ccs];
    settings = { ...before.settings, enabledStores: ['gsmok', 'ccs'], startDone: false };
    await start();
  });
  afterAll(() => ({ settings, initialStores } = before));

  it('keeps the offers, statuses, filters and card, and still takes later updates', async () => {
    submit();
    await flush();
    push({ searchId, storeId: 'gsmok', status: { kind: 'ok', count: 2, guest: true }, products: [product(), white] });
    $('#filters button[data-color=czarny]').click();
    expect(rows()).toBe(1);
    await repeat();
    expect(rows()).toBe(1);
    expect(pressed()).toBe(1);
    expect($('#answered').textContent).toBe('1 z 2');
    expect($('.start-login').dataset['storeId']).toBe('gsmok');
    ccsAnswers();
    expect(rows()).toBe(2);
    expect($('#answered').textContent).toBe('2 z 2');
  });

  it('closes open settings and shows the offers it had', async () => {
    submit();
    await flush();
    push({ searchId, storeId: 'gsmok', status: { kind: 'ok', count: 1, guest: true }, products: [product()] });
    $('#settings-link').click();
    await repeat();
    expect([$('#settings').hidden, $('#results').hidden, rows()]).toEqual([true, false, 1]);
  });

  it('takes an update of the running search that arrives while the repeat is being answered', async () => {
    submit();
    await flush();
    let reply = (): void => undefined;
    api.search.mockImplementationOnce(() => new Promise<number>((done) => (reply = () => done(searchId))));
    submit();
    await flush();
    ccsAnswers();
    reply();
    await flush();
    expect(rows()).toBe(1);
  });

  it('takes the updates that arrive before the id of a search submitted twice', async () => {
    const replies: (() => void)[] = [];
    api.search.mockImplementation(() => new Promise<number>((done) => replies.push(() => done(1))));
    searchId = 1;
    submit();
    submit();
    await flush();
    ccsAnswers();
    replies[0]!();
    await flush();
    expect(rows()).toBe(1);
    replies[1]!();
    await flush();
    expect(rows()).toBe(1);
  });

  it('keeps the updates of the newer of two quick searches until its own id arrives', async () => {
    const replies: (() => void)[] = [];
    api.search.mockImplementation(() => {
      const id = ++searchId;
      return new Promise<number>((done) => replies.push(() => done(id)));
    });
    submit('lcd');
    submit('lcd iphone');
    await flush();
    ccsAnswers();
    replies[0]!();
    await flush();
    expect(rows()).toBe(0);
    replies[1]!();
    await flush();
    expect(rows()).toBe(1);
  });
});

describe('controls touched before the settings have loaded', () => {
  const saved: Settings = { ...settings, enabledStores: ['gsmok'], sort: 'title', resultScale: 120, onlyAvailable: true, compareVat: 'netto' };
  let load: () => void;

  beforeEach(async () => {
    const loading = new Promise<void>((done) => (load = done));
    await start({ getSettings: () => loading.then(() => saved) });
  });

  it('save nothing, and show the loaded values afterwards', async () => {
    const sort = $<HTMLSelectElement>('#sort');
    sort.value = 'price-desc';
    sort.dispatchEvent(new Event('change'));
    const scale = $<HTMLInputElement>('#scale');
    scale.value = '150';
    scale.dispatchEvent(new Event('input'));
    scale.dispatchEvent(new Event('change'));
    $<HTMLInputElement>('#only-available').click();
    $('#view-grid').click();
    load();
    await flush();
    expect(api.setSettings).not.toHaveBeenCalled();
    expect([sort.value, scale.value, $<HTMLInputElement>('#only-available').checked]).toEqual(['title', '120', true]);
    expect([$('#results').dataset['view'], $('#view-grid').getAttribute('aria-pressed')]).toEqual(['list', 'false']);
    // The next change keeps the stores the user had selected.
    sort.value = 'price-asc';
    sort.dispatchEvent(new Event('change'));
    expect(api.setSettings).toHaveBeenLastCalledWith({ ...saved, sort: 'price-asc' });
  });

  it('in the open settings are drawn again with the loaded values, the lexicon left alone', async () => {
    $('#settings-link').click();
    $<HTMLInputElement>('#settings input[name=compareVat][value=brutto]').click();
    $<HTMLInputElement>('#settings input[name=rawResults]').click();
    const word = $<HTMLInputElement>('#settings .lex-input[data-add="variant"]');
    word.value = 'pro';
    word.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    load();
    await flush();
    expect([api.setSettings.mock.calls, api.setLexicon.mock.calls]).toEqual([[], []]);
    expect($('#settings').hidden).toBe(false);
    expect($<HTMLInputElement>('#settings input[name=compareVat][value=netto]').checked).toBe(true);
    expect($<HTMLInputElement>('#settings input[name=rawResults]').checked).toBe(false);
    expect($<HTMLInputElement>('#settings input[name=store][value=gsmok]').checked).toBe(true);
  });
});

describe('the banner: a ready update and the notice about the counter', () => {
  const before = settings;
  let updateState: (s: UpdateState) => void;
  const watch = { onUpdateState: (cb: (s: UpdateState) => void) => void (updateState = cb) };
  const open = async (over: Partial<Settings> = {}, delayed: Partial<Api> = {}): Promise<void> => {
    settings = { ...before, ...over };
    await start({ ...watch, ...delayed });
  };
  afterAll(() => {
    settings = before;
  });
  const banner = () => $('#banner');
  const notice = () => banner().textContent!.includes('Program raz dziennie wysyła');
  const press = (text: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === text)!.click();
  const saved = () => api.setSettings.mock.lastCall?.[0] as Settings;

  it('shows the notice once and remembers at once that it was shown, with the counter left on', async () => {
    await open({ countNoticeSeen: false });
    expect(notice()).toBe(true);
    expect(api.setSettings).toHaveBeenCalledTimes(1);
    expect(saved()).toEqual({ ...settings, countNoticeSeen: true, countUse: true });
  });

  it('does not show the notice again', async () => {
    await open({ countNoticeSeen: true });
    expect(banner().hidden).toBe(true);
    expect(api.setSettings).not.toHaveBeenCalled();
  });

  it('keeps the notice until it is clicked, whatever else is saved', async () => {
    await open({ countNoticeSeen: false });
    $('#view-grid').click();
    await flush();
    expect(saved()).toMatchObject({ resultView: 'grid', countNoticeSeen: true });
    expect(notice()).toBe(true);
  });

  it('"Rozumiem" only hides it and gives the keyboard back to the query', async () => {
    await open({ countNoticeSeen: false });
    press('Rozumiem');
    expect(banner().hidden).toBe(true);
    expect(api.setSettings).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe($('#query'));
  });

  it('"Nie wysyłaj" hides it and switches the counter off', async () => {
    await open({ countNoticeSeen: false });
    press('Nie wysyłaj');
    await flush();
    expect(banner().hidden).toBe(true);
    expect(saved()).toMatchObject({ countUse: false, countNoticeSeen: true });
    expect(document.activeElement).toBe($('#query'));
  });

  it('"Nie wysyłaj" holds when the settings are open and another field is changed next', async () => {
    await open({ countNoticeSeen: false });
    $('#settings-link').click();
    press('Nie wysyłaj');
    expect($<HTMLInputElement>('#settings input[name=countUse]').checked).toBe(false);
    $('#settings input[name=rawResults]').click();
    await flush();
    expect(saved()).toMatchObject({ rawResults: true, countUse: false });
  });

  it('shows an update that was ready before the window asked', async () => {
    await open({ countNoticeSeen: true }, { getAppInfo: async () => ({ version: '1.0.0', update: { kind: 'ready', version: '1.1.0' } }) });
    expect(banner().textContent).toContain('Nowa wersja 1.1.0 jest gotowa.');
  });

  it('does not lose an update that gets ready while the rest is still loading', async () => {
    let load = (): void => undefined;
    const stores = new Promise<StoreInfo[]>((done) => (load = () => done(initialStores)));
    await open({ countNoticeSeen: true }, { getStores: () => stores });
    updateState({ kind: 'ready', version: '1.1.0' });
    load();
    await flush();
    expect(banner().textContent).toContain('Nowa wersja 1.1.0 jest gotowa.');
  });

  it('does not take the focus from the query being typed', async () => {
    await open({ countNoticeSeen: true });
    $('#query').focus();
    updateState({ kind: 'ready', version: '1.1.0' });
    expect(banner().hidden).toBe(false);
    expect(document.activeElement).toBe($('#query'));
  });

  it('restarts and checks only on a click', async () => {
    await open({ countNoticeSeen: true });
    updateState({ kind: 'ready', version: '1.1.0' });
    expect(api.restartToUpdate).not.toHaveBeenCalled();
    press('Uruchom ponownie');
    expect(api.restartToUpdate).toHaveBeenCalledTimes(1);
    $('#settings-link').click();
    expect($('#settings').textContent).toContain('Wersja 1.0.0');
    expect(api.checkUpdates).not.toHaveBeenCalled();
    press('Sprawdź aktualizacje');
    expect(api.checkUpdates).toHaveBeenCalledTimes(1);
  });

  it('opens the window for reporting a mistake from the settings', async () => {
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    await open({ countNoticeSeen: true });
    $('#settings-link').click();
    expect(document.querySelector('dialog')).toBeNull();
    press('Zgłoś błąd');
    await flush();
    expect($<HTMLDialogElement>('dialog.report').open).toBe(true);
    expect($('#settings').hidden).toBe(false);
  });

  it('counts the diagnostic files whenever the settings open, and again once they were removed', async () => {
    let files = 3;
    const line = (): string | null => $('#settings .diagnostics-line').textContent;
    await open({ countNoticeSeen: true }, { countDiagnostics: async () => files, clearDiagnostics: vi.fn(async () => { files = 1; return 2; }) });
    $('#settings-link').click();
    await flush();
    expect(line()).toBe('Zapisy diagnostyczne: 3');
    press('Usuń zapisy');
    await flush();
    // What could not be removed is still counted.
    expect(line()).toBe('Zapisy diagnostyczne: 1');
    $('#settings-link').click();
    files = 2;
    $('#settings-link').click();
    await flush();
    expect(line()).toBe('Zapisy diagnostyczne: 2');
  });

  it('opens the release page only on a click, and the row stays', async () => {
    await open({ countNoticeSeen: true });
    updateState({ kind: 'available', version: '1.1.0' });
    expect(api.openRelease).not.toHaveBeenCalled();
    press('Otwórz stronę wydania');
    // The version is the main process's to know.
    expect(api.openRelease.mock.calls).toEqual([[]]);
    expect(api.restartToUpdate).not.toHaveBeenCalled();
    expect(banner().textContent).toContain('Jest nowa wersja 1.1.0.');
  });

  it('refreshes only the status line of open settings, so a half-typed cost stays', async () => {
    await open({ countNoticeSeen: true });
    $('#settings-link').click();
    const cost = $<HTMLInputElement>('#settings input[name=shipCost]');
    cost.value = '12,';
    updateState({ kind: 'checking' });
    expect($('#settings [role=status]').textContent).toBe('Sprawdzam…');
    expect($<HTMLInputElement>('#settings input[name=shipCost]')).toBe(cost);
    expect(cost.value).toBe('12,');
  });
});
