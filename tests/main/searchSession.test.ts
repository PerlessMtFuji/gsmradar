import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreAdapter } from '../../src/core/adapter';
import type { PageDriver } from '../../src/core/runner';
import { createSearchSession } from '../../src/main/searchSession';
import { parsePrice } from '../../src/shared/price';
import { DEFAULT_SETTINGS, type Settings, type StoreUpdate } from '../../src/shared/types';

function adapter(id: string): StoreAdapter {
  return {
    id,
    name: id.toUpperCase(),
    homeUrl: `https://${id}.test/`,
    loginUrl: `https://${id}.test/login`,
    defaultCurrency: 'PLN',
    defaultVatMode: 'netto',
    requiresLogin: false,
    selectors: { results: '.p', empty: '.none', loggedIn: '.logout' },
    startSearch: (query) => ({ kind: 'url', url: `https://${id}.test/s?q=${query}` }),
    extract: (doc) =>
      [...doc.querySelectorAll('.p')].map((el) => ({
        storeId: id,
        title: el.textContent ?? '',
        price: parsePrice('10,00 zł', { currency: 'PLN', vatMode: 'netto' }),
        availabilityText: '',
        inStock: null,
        url: `https://${id}.test/p`,
      })),
  };
}

/** A page that shows results for `query` after `readyAfterPolls` probes — or never. */
function driver(readyAfterPolls: number): PageDriver {
  let polls = 0;
  let query = '';
  return {
    async start(s) {
      query = new URL(s.url).searchParams.get('q') ?? '';
    },
    async probe() {
      return ++polls > readyAfterPolls ? '.p' : null;
    },
    async loaded() {
      return false;
    },
    async snapshot() {
      return { html: `<div class="p">${query}</div>`, url: 'https://x.test/' };
    },
    dispose() {},
  };
}

const parse = (html: string, url: string) => new JSDOM(html, { url }).window.document;

function setup(
  settings: Settings = DEFAULT_SETTINGS,
  readyAfterPolls: () => number = () => 0,
  stores: StoreAdapter[] = [adapter('a'), adapter('b')],
) {
  const updates: StoreUpdate[] = [];
  const made: string[] = [];
  const session = createSearchSession({
    getAdapters: () => stores,
    makeDriver: (id) => {
      made.push(id);
      return driver(readyAfterPolls());
    },
    parse,
    getSettings: () => settings,
    emit: (u) => updates.push(u),
  });
  return { session, updates, made };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('createSearchSession', () => {
  it('announces each enabled store as searching, then delivers its results', async () => {
    const { session, updates } = setup();
    const id = session.search('lcd');
    await vi.advanceTimersByTimeAsync(1000);
    const forA = updates.filter((u) => u.storeId === 'a');
    expect(forA.map((u) => u.status.kind)).toEqual(['searching', 'ok']);
    expect(forA[1]).toMatchObject({ searchId: id, status: { kind: 'ok', count: 1, guest: true } });
    expect(forA[1]?.products.map((p) => p.title)).toEqual(['lcd']);
    expect(updates.filter((u) => u.storeId === 'b').map((u) => u.status.kind)).toEqual(['searching', 'ok']);
  });

  it('reports a disabled store as disabled without opening a page for it', async () => {
    const { session, updates, made } = setup({ ...DEFAULT_SETTINGS, disabledStores: ['b'] });
    session.search('lcd');
    await vi.advanceTimersByTimeAsync(1000);
    expect(updates.filter((u) => u.storeId === 'b').map((u) => u.status)).toEqual([{ kind: 'disabled' }]);
    expect(made).toEqual(['a']);
  });

  it('drops late results of a search that was replaced by a newer one', async () => {
    let call = 0;
    // The first search's two pages need 8 polls (2 s); the second search's pages are ready at once.
    const { session, updates } = setup(DEFAULT_SETTINGS, () => (call++ < 2 ? 8 : 0));
    const first = session.search('iphone');
    await vi.advanceTimersByTimeAsync(500);
    const second = session.search('samsung');
    await vi.advanceTimersByTimeAsync(5000);

    const results = updates.filter((u) => u.status.kind !== 'searching');
    expect(results.every((u) => u.searchId === second)).toBe(true);
    expect(results.flatMap((u) => u.products.map((p) => p.title))).toEqual(['samsung', 'samsung']);
    expect(first).not.toBe(second);
  });

  it('does not query the stores again when the same search is repeated while it is still running', async () => {
    const { session, updates, made } = setup(DEFAULT_SETTINGS, () => 8);
    const first = session.search('lcd');
    await vi.advanceTimersByTimeAsync(300);
    expect(session.search('lcd')).toBe(first);
    expect(made).toEqual(['a', 'b']);
    await vi.advanceTimersByTimeAsync(5000);
    expect(updates.filter((u) => u.status.kind === 'ok').map((u) => u.searchId)).toEqual([first, first]);
  });

  it('runs the same search again once the previous run has finished', async () => {
    const { session, made } = setup();
    const first = session.search('lcd');
    await vi.advanceTimersByTimeAsync(2000);
    expect(session.search('lcd')).toBeGreaterThan(first);
    expect(made).toEqual(['a', 'b', 'a', 'b']);
  });

  it('includes a store added to the list between two searches in the second one', async () => {
    const stores = [adapter('a')];
    const { session, updates, made } = setup(DEFAULT_SETTINGS, () => 0, stores);
    session.search('lcd');
    await vi.advanceTimersByTimeAsync(1000);
    expect(made).toEqual(['a']);

    stores.push(adapter('u-nowa-pl'));
    const second = session.search('lcd');
    await vi.advanceTimersByTimeAsync(1000);
    expect(made).toEqual(['a', 'a', 'u-nowa-pl']);
    expect(updates.filter((u) => u.searchId === second && u.storeId === 'u-nowa-pl').map((u) => u.status.kind)).toEqual([
      'searching',
      'ok',
    ]);
  });

  it('stops one store on request and emits nothing more for it, while the others finish', async () => {
    const { session, updates } = setup(DEFAULT_SETTINGS, () => 8);
    const id = session.search('lcd');
    await vi.advanceTimersByTimeAsync(300);
    session.cancel('a');
    await vi.advanceTimersByTimeAsync(5000);
    expect(updates.filter((u) => u.storeId === 'a').map((u) => u.status.kind)).toEqual(['searching']);
    expect(updates.filter((u) => u.storeId === 'b').map((u) => [u.searchId, u.status.kind])).toEqual([
      [id, 'searching'],
      [id, 'ok'],
    ]);
  });

  it('lets the same search run again after its only running store was stopped', async () => {
    const { session, made } = setup(DEFAULT_SETTINGS, () => 8, [adapter('a')]);
    const first = session.search('lcd');
    await vi.advanceTimersByTimeAsync(300);
    session.cancel('a');
    await vi.advanceTimersByTimeAsync(100);
    expect(session.search('lcd')).toBeGreaterThan(first);
    expect(made).toEqual(['a', 'a']);
  });

  it('ignores stopping a store that is not searching', () => {
    const { session } = setup();
    expect(() => session.cancel('zzz')).not.toThrow();
  });

  it('hands out increasing search ids', () => {
    const { session } = setup();
    const first = session.search('a');
    expect(session.search('b')).toBeGreaterThan(first);
  });

  it('uses the timeout from settings', async () => {
    const { session, updates } = setup({ ...DEFAULT_SETTINGS, timeoutMs: 5000 }, () => Infinity);
    session.search('lcd');
    await vi.advanceTimersByTimeAsync(4000);
    expect(updates.some((u) => u.status.kind === 'timeout')).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(updates.filter((u) => u.status.kind === 'timeout').map((u) => u.storeId).sort()).toEqual(['a', 'b']);
  });
});
