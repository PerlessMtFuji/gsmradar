// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Api } from '../../src/shared/api';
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
let api: { [K in keyof Api]: ReturnType<typeof vi.fn> };
const settings: Settings = { ...DEFAULT_SETTINGS, sort: 'title', availableFirst: false };

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

async function start(): Promise<void> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  document.body.replaceChildren(...[...doc.body.children].filter((n) => n.tagName !== 'SCRIPT'));
  api = {
    search: vi.fn(async () => 1),
    onStoreUpdate: vi.fn((cb: (u: StoreUpdate) => void) => (push = cb)),
    getStores: vi.fn(async () => [{ id: 'gsmok', name: 'GSMOK' }]),
    getSettings: vi.fn(async () => settings),
    setSettings: vi.fn(async (s: Settings) => s),
    getLexicon: vi.fn(async () => ({ synonyms: [], variants: [] })),
    openStore: vi.fn(async () => undefined),
    clearSession: vi.fn(async () => undefined),
    openLexiconFile: vi.fn(async () => undefined),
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
