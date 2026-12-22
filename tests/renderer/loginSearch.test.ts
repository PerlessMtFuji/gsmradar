// @vitest-environment jsdom
// The real window (app.ts) on the real search session: what the login card tells the user to do must work.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { StoreAdapter } from '../../src/core/adapter';
import { createSearchSession, type SearchSession } from '../../src/main/searchSession';
import type { Api, StoreInfo } from '../../src/shared/api';
import { DEFAULT_SETTINGS, type Settings, type StoreUpdate } from '../../src/shared/types';

const html = readFileSync(resolve(__dirname, '../../src/renderer/index.html'), 'utf-8');
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

const info = (id: string): StoreInfo => ({ id, name: id, userAdded: false, currency: 'PLN', supported: false, overridesSupported: false });
const adapter = (id: string): StoreAdapter => ({
  id,
  name: id,
  homeUrl: `https://${id}.test/`,
  loginUrl: `https://${id}.test/login`,
  defaultCurrency: 'PLN',
  defaultVatMode: 'brutto',
  requiresLogin: false,
  selectors: { results: '.p', empty: '.none', loggedIn: '.logout' },
  startSearch: () => ({ kind: 'url', url: `https://${id}.test/s` }),
  extract: () => [
    {
      storeId: id,
      title: 'LCD iPhone 13',
      price: { amount: 100, currency: 'PLN', vatMode: 'brutto', text: '100 zł' },
      availabilityText: '',
      inStock: true,
      url: `https://${id}.test/p`,
    },
  ],
});

let session: SearchSession;
let loggedIn: boolean;
/** Every page opened in a shop, in order. */
let sent: string[];

beforeEach(async () => {
  vi.useFakeTimers();
  loggedIn = false;
  sent = [];
  let settings: Settings = { ...DEFAULT_SETTINGS, enabledStores: ['gsmok', 'slow'], startDone: false };
  let push: (u: StoreUpdate) => void = () => undefined;
  session = createSearchSession({
    getAdapters: () => [adapter('gsmok'), adapter('slow')],
    makeDriver: (id) => {
      sent.push(id);
      return {
        start: async () => undefined,
        // "slow" never shows anything: the search is still running for the whole test.
        probe: async (selectors) => (id === 'gsmok' && selectors.includes('.p') ? '.p' : null),
        loaded: async () => false,
        snapshot: async () => ({ html: loggedIn ? '<a class="logout"></a>' : '<p></p>', url: 'https://gsmok.test/s' }),
        dispose: () => undefined,
      };
    },
    parse: (page) => new DOMParser().parseFromString(page, 'text/html'),
    getSettings: () => settings,
    emit: (u) => push(u),
  });
  const api: Partial<Api> = {
    search: async (query) => session.search(query),
    onStoreUpdate: (cb) => void (push = cb),
    onStoresChanged: () => undefined,
    getStores: async () => [info('gsmok'), info('slow')],
    getSettings: async () => settings,
    setSettings: async (next) => (settings = next),
    getLexicon: async () => ({ synonyms: [], variants: [] }),
    loginStore: async () => undefined,
    getAppInfo: async () => ({ version: '1.0.0', update: { kind: 'idle' } }),
    onUpdateState: () => undefined,
  };
  (window as unknown as { api: unknown }).api = api;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  document.body.replaceChildren(...[...doc.body.children].filter((n) => n.tagName !== 'SCRIPT'));
  vi.resetModules();
  await import('../../src/renderer/app');
  await vi.advanceTimersByTimeAsync(0);
});
afterEach(() => vi.useRealTimers());

const rows = () => document.querySelectorAll('tr.result').length;
async function submit(wait = 2000): Promise<void> {
  $<HTMLInputElement>('#query').value = 'lcd iphone 13';
  $<HTMLFormElement>('#search-form').requestSubmit();
  await vi.advanceTimersByTimeAsync(wait);
}

it('the same phrase after logging in from the card searches again and confirms the login', async () => {
  await submit();
  expect([rows(), sent]).toEqual([1, ['gsmok', 'slow']]);
  $('.start-login-open').click();

  // Enter before logging in: nothing is sent twice, and the offers and the card stay.
  await submit();
  expect([rows(), sent]).toEqual([1, ['gsmok', 'slow']]);
  expect($('.start-login').textContent).toContain('wyszukaj jeszcze raz');

  // The user logs in and leaves the store's window (storeWindows.ts reports it, main.ts passes it on).
  loggedIn = true;
  session.forgetRepeat();
  // Enter held down.
  await submit(0);
  await submit(0);
  await submit();
  expect([rows(), sent]).toEqual([1, ['gsmok', 'slow', 'gsmok', 'slow']]);
  expect(document.querySelector('.start-login')).toBeNull();
});
