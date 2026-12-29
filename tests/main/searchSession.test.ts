import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreAdapter } from '../../src/core/adapter';
import type { PageDriver } from '../../src/core/runner';
import { createSearchSession } from '../../src/main/searchSession';
import { parsePrice } from '../../src/shared/price';
import { DEFAULT_SETTINGS, type Settings, type StoreUpdate } from '../../src/shared/types';

/** Every store id these tests use, selected: a store is searched only when the user picked it. */
const ON: Settings = {
  ...DEFAULT_SETTINGS,
  enabledStores: ['a', 'b', 'u-nowa-pl', ...Array.from({ length: 30 }, (_, i) => `s${i + 1}`)],
};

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
  settings: Settings = ON,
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

describe('a store whose page never answers', () => {
  /** One store at a time: `a` never answers, `b` has results at once. */
  function stuck() {
    const updates: StoreUpdate[] = [];
    const dispose = vi.fn();
    const session = createSearchSession({
      getAdapters: () => [adapter('a'), adapter('b')],
      makeDriver: (id) => (id === 'a' ? { ...driver(0), probe: () => new Promise(() => undefined), dispose } : driver(0)),
      parse,
      getSettings: () => ON,
      emit: (u) => updates.push(u),
      maxParallel: 1,
    });
    return { session, dispose, of: (id: string) => updates.filter((u) => u.storeId === id).map((u) => u.status.kind) };
  }

  it('is closed when cancelled, and the next one starts', async () => {
    const { session, dispose, of } = stuck();
    session.search('lcd');
    await vi.advanceTimersByTimeAsync(1000);
    expect([of('a'), of('b')]).toEqual([['searching'], ['queued']]);
    session.cancel('a');
    expect(dispose).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect([of('a'), of('b')]).toEqual([['searching'], ['queued', 'searching', 'ok']]);
  });

  it('runs out of time, and the next one starts', async () => {
    const { session, dispose, of } = stuck();
    session.search('lcd');
    await vi.advanceTimersByTimeAsync(ON.timeoutMs + 4000);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect([of('a'), of('b')]).toEqual([['searching', 'timeout'], ['queued', 'searching', 'ok']]);
  });
});

describe('createSearchSession', () => {
  it('hands a timed-out store to the timeout log', async () => {
    const reports: string[] = [];
    const session = createSearchSession({
      getAdapters: () => [adapter('a')],
      makeDriver: () => driver(Infinity),
      parse,
      getSettings: () => ON,
      emit: () => undefined,
      onTimeout: (r) => reports.push(`${r.storeId} ${r.stage}`),
    });
    session.search('lcd');
    await vi.advanceTimersByTimeAsync(ON.timeoutMs + 2000);
    expect(reports).toEqual(['a waiting']);
  });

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

  it('searches only the stores the user selected and says nothing about the others', async () => {
    const { session, updates, made } = setup({ ...ON, enabledStores: ['c', 'a'] }, () => 0, [adapter('a'), adapter('b'), adapter('c')]);
    session.search('lcd');
    await vi.advanceTimersByTimeAsync(1000);
    expect(made).toEqual(['a', 'c']);
    expect(updates.filter((u) => u.storeId === 'b')).toEqual([]);
  });

  it.each([
    ['nothing is selected', []],
    ['only a store the program no longer knows is selected', ['zzz']],
  ])('opens no page and reports nothing when %s', async (_name, enabledStores) => {
    const { session, updates, made } = setup({ ...ON, enabledStores });
    session.search('lcd');
    await vi.advanceTimersByTimeAsync(1000);
    expect(made).toEqual([]);
    expect(updates).toEqual([]);
  });

  it('searches again when the same phrase is repeated after the selection changed mid-search', async () => {
    let settings: Settings = { ...ON, enabledStores: ['a'] };
    const updates: StoreUpdate[] = [];
    const made: string[] = [];
    const session = createSearchSession({
      getAdapters: () => [adapter('a'), adapter('b')],
      makeDriver: (id) => {
        made.push(id);
        return driver(id === 'a' && made.length === 1 ? Infinity : 0);
      },
      parse,
      getSettings: () => settings,
      emit: (u) => updates.push(u),
    });
    const first = session.search('lcd');
    await vi.advanceTimersByTimeAsync(500);
    // The same selection: an impatient repeat is still not sent again.
    expect(session.search('lcd')).toBe(first);

    settings = { ...ON, enabledStores: ['a', 'b'] };
    const second = session.search('lcd');
    await vi.advanceTimersByTimeAsync(1000);
    expect(second).not.toBe(first);
    expect(made).toEqual(['a', 'a', 'b']);
    expect(updates.filter((u) => u.searchId === second && u.status.kind === 'ok').map((u) => u.storeId).sort()).toEqual(['a', 'b']);
  });

  it('counts the queue among the selected stores only', async () => {
    const stores = Array.from({ length: 9 }, (_, i) => adapter(`s${i + 1}`));
    const updates: StoreUpdate[] = [];
    const session = createSearchSession({
      getAdapters: () => stores,
      makeDriver: () => driver(Infinity),
      parse,
      getSettings: () => ({ ...ON, enabledStores: ['s1', 's3', 's5', 's7', 's9'] }),
      emit: (u) => updates.push(u),
      maxParallel: 4,
    });
    session.search('lcd');
    await vi.advanceTimersByTimeAsync(100);
    expect(updates.filter((u) => u.status.kind === 'queued').map((u) => u.storeId)).toEqual(['s9']);
    expect(updates.filter((u) => u.status.kind === 'searching').map((u) => u.storeId)).toEqual(['s1', 's3', 's5', 's7']);
  });

  it('drops late results of a search that was replaced by a newer one', async () => {
    let call = 0;
    // The first search's two pages need 8 polls (2 s); the second search's pages are ready at once.
    const { session, updates } = setup(ON, () => (call++ < 2 ? 8 : 0));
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
    const { session, updates, made } = setup(ON, () => 8);
    const first = session.search('lcd');
    await vi.advanceTimersByTimeAsync(300);
    expect(session.search('lcd')).toBe(first);
    expect(made).toEqual(['a', 'b']);
    await vi.advanceTimersByTimeAsync(5000);
    expect(updates.filter((u) => u.status.kind === 'ok').map((u) => u.searchId)).toEqual([first, first]);
  });

  it('searches again for real, once, after it is told to forget the repeat', async () => {
    const { session, updates, made } = setup(ON, () => 8);
    const first = session.search('lcd');
    await vi.advanceTimersByTimeAsync(300);
    session.forgetRepeat();
    const second = session.search('lcd');
    expect(second).toBeGreaterThan(first);
    expect(session.search('lcd')).toBe(second);
    expect(made).toEqual(['a', 'b', 'a', 'b']);
    await vi.advanceTimersByTimeAsync(5000);
    expect(updates.filter((u) => u.status.kind === 'ok').map((u) => u.searchId)).toEqual([second, second]);
  });

  it('searches again for a store stopped and selected anew while another one still works', async () => {
    const { session, made } = setup(ON, () => 8);
    const first = session.search('lcd');
    await vi.advanceTimersByTimeAsync(300);
    session.cancel('a');
    expect(session.search('lcd')).toBeGreaterThan(first);
    expect(made).toEqual(['a', 'b', 'a', 'b']);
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
    const { session, updates, made } = setup(ON, () => 0, stores);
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
    const { session, updates } = setup(ON, () => 8);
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
    const { session, made } = setup(ON, () => 8, [adapter('a')]);
    const first = session.search('lcd');
    await vi.advanceTimersByTimeAsync(300);
    session.cancel('a');
    await vi.advanceTimersByTimeAsync(100);
    expect(session.search('lcd')).toBeGreaterThan(first);
    expect(made).toEqual(['a', 'a']);
  });

  it('ignores stopping a store that is not searching', () => {
    const { session, updates } = setup();
    expect(() => session.cancel('zzz', 'powód')).not.toThrow();
    expect(updates).toEqual([]);
  });

  it('says why a store was stopped when it stays on the list, working or waiting, but not once it had finished', async () => {
    const { session, updates } = setup(ON, () => 8, Array.from({ length: 7 }, (_, i) => adapter(`s${i + 1}`)));
    const searchId = session.search('lcd');
    session.cancel('s1', 'powód');
    session.cancel('s7', 'powód');
    const why = (storeId: string) => ({ searchId, storeId, status: { kind: 'error', message: 'powód' }, products: [] });
    expect(updates.slice(-2)).toEqual([why('s1'), why('s7')]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(updates.filter((u) => ['s1', 's7'].includes(u.storeId) && u.status.kind === 'ok')).toEqual([]);
    const before = updates.length;
    session.cancel('s2', 'powód');
    expect(updates).toHaveLength(before);
  });

  it('hands out increasing search ids', () => {
    const { session } = setup();
    const first = session.search('a');
    expect(session.search('b')).toBeGreaterThan(first);
  });

  describe('queue', () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `s${i + 1}`);
    const kinds = (updates: StoreUpdate[], storeId: string) =>
      updates.filter((u) => u.storeId === storeId).map((u) => u.status.kind);

    /** Drivers whose page never shows results until `finish(id)` is called, so a store's end is under test control. */
    function manual(
      count: number,
      maxParallel: number,
      overrides: { makeDriver?: (id: string) => PageDriver; emit?: (u: StoreUpdate, push: () => void) => void } = {},
    ) {
      const stores = ids(count).map(adapter);
      const updates: StoreUpdate[] = [];
      const made: string[] = [];
      const ready = new Set<string>();
      const session = createSearchSession({
        getAdapters: () => stores,
        makeDriver:
          overrides.makeDriver ??
          ((id) => {
            made.push(id);
            const d = driver(0);
            return { ...d, probe: async () => (ready.has(id) ? '.p' : null) };
          }),
        parse,
        getSettings: () => ON,
        emit: (u) => (overrides.emit ? overrides.emit(u, () => updates.push(u)) : updates.push(u)),
        maxParallel,
      });
      return { session, updates, made, finish: (id: string) => ready.add(id) };
    }

    it('starts only maxParallel stores and marks the rest as queued', async () => {
      const { session, updates, made } = manual(8, 3);
      session.search('lcd');
      await vi.advanceTimersByTimeAsync(300);
      expect(made).toEqual(['s1', 's2', 's3']);
      for (const id of ['s1', 's2', 's3']) expect(kinds(updates, id)).toEqual(['searching']);
      for (const id of ids(8).slice(3)) expect(kinds(updates, id)).toEqual(['queued']);
    });

    it('starts the next queued store, in list order, when one finishes', async () => {
      const { session, updates, made, finish } = manual(8, 3);
      session.search('lcd');
      await vi.advanceTimersByTimeAsync(300);
      finish('s2');
      await vi.advanceTimersByTimeAsync(1000);
      expect(kinds(updates, 's2')).toEqual(['searching', 'ok']);
      expect(made).toEqual(['s1', 's2', 's3', 's4']);
      expect(kinds(updates, 's4')).toEqual(['queued', 'searching']);
      expect(kinds(updates, 's5')).toEqual(['queued']);
    });

    it('defaults to six at a time', async () => {
      const stores = ids(9).map(adapter);
      const made: string[] = [];
      const session = createSearchSession({
        getAdapters: () => stores,
        makeDriver: (id) => (made.push(id), driver(Infinity)),
        parse,
        getSettings: () => ON,
        emit: () => {},
      });
      session.search('lcd');
      await vi.advanceTimersByTimeAsync(300);
      expect(made).toEqual(ids(6));
    });

    it('never starts, nor emits for, a queued store of a replaced search', async () => {
      const { session, updates, made, finish } = manual(4, 2);
      const first = session.search('lcd');
      await vi.advanceTimersByTimeAsync(300);
      const second = session.search('led');
      await vi.advanceTimersByTimeAsync(300);
      // Only the second search's own first two stores were started after the replacement.
      expect(made).toEqual(['s1', 's2', 's1', 's2']);
      for (const id of ids(4)) finish(id);
      await vi.advanceTimersByTimeAsync(5000);
      expect(made).toEqual(['s1', 's2', 's1', 's2', 's3', 's4']);
      expect(updates.filter((u) => u.searchId === first).map((u) => u.status.kind)).not.toContain('ok');
      expect(updates.filter((u) => u.searchId === first && ['s3', 's4'].includes(u.storeId)).map((u) => u.status.kind)).toEqual([
        'queued',
        'queued',
      ]);
      expect(updates.filter((u) => u.searchId === second && u.status.kind === 'ok').length).toBe(4);
    });

    it('never starts a queued store that was cancelled and lets the queue move on', async () => {
      const { session, updates, made, finish } = manual(4, 2);
      session.search('lcd');
      await vi.advanceTimersByTimeAsync(300);
      session.cancel('s3');
      finish('s1');
      await vi.advanceTimersByTimeAsync(1000);
      expect(made).toEqual(['s1', 's2', 's4']);
      expect(kinds(updates, 's3')).toEqual(['queued']);
      expect(kinds(updates, 's4')).toEqual(['queued', 'searching']);
    });

    it('frees the slot when a running store is cancelled', async () => {
      const { session, made } = manual(3, 2);
      session.search('lcd');
      await vi.advanceTimersByTimeAsync(300);
      session.cancel('s1');
      await vi.advanceTimersByTimeAsync(300);
      expect(made).toEqual(['s1', 's2', 's3']);
    });

    it('reports an error when makeDriver throws and starts the next store', async () => {
      const made: string[] = [];
      const { session, updates } = manual(3, 1, {
        makeDriver: (id) => {
          made.push(id);
          if (id === 's1') throw new Error('boom');
          return driver(0);
        },
      });
      session.search('lcd');
      await vi.advanceTimersByTimeAsync(5000);
      expect(updates.find((u) => u.storeId === 's1' && u.status.kind === 'error')?.status).toEqual({ kind: 'error', message: 'boom' });
      expect(made).toEqual(['s1', 's2', 's3']);
      expect(kinds(updates, 's3')).toEqual(['queued', 'searching', 'ok']);
    });

    it('frees the slot when emitting a store outcome throws, so the queue moves on and the phrase can run again', async () => {
      let thrown = false;
      const { session, updates, made, finish } = manual(2, 1, {
        emit: (u, push) => {
          if (u.storeId === 's1' && u.status.kind === 'ok' && !thrown) {
            thrown = true;
            throw new Error('window gone');
          }
          push();
        },
      });
      session.search('lcd');
      await vi.advanceTimersByTimeAsync(300);
      finish('s1');
      finish('s2');
      await vi.advanceTimersByTimeAsync(2000);
      expect(thrown).toBe(true);
      expect(made).toEqual(['s1', 's2']);
      expect(kinds(updates, 's2')).toEqual(['queued', 'searching', 'ok']);
      // Nothing is left pending: the same phrase runs again.
      session.search('lcd');
      expect(made).toEqual(['s1', 's2', 's1']);
    });

    it('moves on when emitting "searching" throws: the store is not counted as pending any more', async () => {
      const { session, updates, made, finish } = manual(2, 1, {
        emit: (u, push) => {
          if (u.storeId === 's1' && u.status.kind === 'searching') throw new Error('window gone');
          push();
        },
      });
      session.search('lcd');
      await vi.advanceTimersByTimeAsync(300);
      finish('s2');
      await vi.advanceTimersByTimeAsync(2000);
      expect(made).toEqual(['s2']);
      expect(kinds(updates, 's2')).toEqual(['queued', 'searching', 'ok']);
      session.search('lcd');
      expect(made).toEqual(['s2', 's2']);
    });

    it('counts a queued store\'s time limit from when it starts working, not from the search', async () => {
      const stores = ids(2).map(adapter);
      const updates: StoreUpdate[] = [];
      const ready = new Set<string>();
      const session = createSearchSession({
        getAdapters: () => stores,
        makeDriver: (id) => ({ ...driver(0), probe: async () => (ready.has(id) ? '.p' : null) }),
        parse,
        getSettings: () => ({ ...ON, timeoutMs: 5000 }),
        emit: (u) => updates.push(u),
        maxParallel: 1,
      });
      session.search('lcd');
      await vi.advanceTimersByTimeAsync(4000);
      ready.add('s1');
      await vi.advanceTimersByTimeAsync(1000);
      expect(kinds(updates, 's1')).toEqual(['searching', 'ok']);
      expect(kinds(updates, 's2')).toEqual(['queued', 'searching']);
      // 5 s after the search started, s2 has worked only ~1 s of its 5 s.
      await vi.advanceTimersByTimeAsync(3000);
      expect(kinds(updates, 's2')).toEqual(['queued', 'searching']);
      await vi.advanceTimersByTimeAsync(2500);
      expect(kinds(updates, 's2')).toEqual(['queued', 'searching', 'timeout']);
    });

    it('returns the same id for a repeated phrase while something is still waiting in the queue', async () => {
      const { session, made } = manual(4, 1);
      const first = session.search('lcd');
      await vi.advanceTimersByTimeAsync(300);
      expect(session.search('lcd')).toBe(first);
      expect(made).toEqual(['s1']);
    });
  });

  it('uses the timeout from settings', async () => {
    const { session, updates } = setup({ ...ON, timeoutMs: 5000 }, () => Infinity);
    session.search('lcd');
    await vi.advanceTimersByTimeAsync(4000);
    expect(updates.some((u) => u.status.kind === 'timeout')).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(updates.filter((u) => u.status.kind === 'timeout').map((u) => u.storeId).sort()).toEqual(['a', 'b']);
  });
});
