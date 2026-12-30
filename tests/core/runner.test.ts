import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchStart, StoreAdapter } from '../../src/core/adapter';
import { LoginElsewhere, type PageDriver, readingInDoubt, type ResultsRequest, RETEACH_MESSAGE, runStoreSearch, statusLabel, type TimeoutReport } from '../../src/core/runner';
import { parsePrice } from '../../src/shared/price';

const adapter: StoreAdapter = {
  id: 'test',
  name: 'Test',
  homeUrl: 'https://shop.test/',
  loginUrl: 'https://shop.test/login',
  defaultCurrency: 'PLN',
  defaultVatMode: 'netto',
  requiresLogin: false,
  selectors: { results: '.p', empty: '.none', loginPage: '#login', loggedIn: '.logout' },
  startSearch: (query) => ({ kind: 'url', url: `https://shop.test/s?q=${encodeURIComponent(query)}` }),
  extract: (doc) =>
    [...doc.querySelectorAll('.p')].map((el) => ({
      storeId: 'test',
      title: el.textContent ?? '',
      price: parsePrice('10,00 zł', { currency: 'PLN', vatMode: 'netto' }),
      availabilityText: '',
      inStock: null,
      url: 'https://shop.test/p/' + (el.textContent ?? ''),
    })),
};

interface FakeOptions {
  /** What probe() finds on each successive poll; the last entry repeats. */
  hits?: (string | null)[];
  loaded?: boolean;
  html?: string;
  startError?: Error;
  /** How long start() takes, as when a page is slow to load. */
  startMs?: number;
  /** Page content some time after the first card appeared (late-rendering shops). */
  lateHtml?: { afterMs: number; html: string };
  /** The host of another site the page wanted to go to. */
  refusedHost?: string;
  /** Since when after the start of the search the page stands on another site (a login service), and until when. */
  away?: { fromMs: number; toMs?: number };
  /** What became of the request for the results on each successive poll; the last entry repeats. */
  request?: ResultsRequest[];
}

class FakeDriver implements PageDriver {
  started: SearchStart | undefined;
  disposed = false;
  private poll = 0;
  private firstHitAt: number | undefined;
  constructor(private o: FakeOptions = {}) {}
  async start(s: SearchStart) {
    if (this.o.startError) throw this.o.startError;
    if (this.o.startMs) await new Promise((resolve) => setTimeout(resolve, this.o.startMs));
    this.started = s;
  }
  async probe(selectors: string[], _atOnce?: boolean): Promise<string | null> {
    const hits = this.o.hits ?? [null];
    const hit = hits[Math.min(this.poll++, hits.length - 1)] ?? null;
    const found = hit !== null && selectors.includes(hit) ? hit : null;
    if (found !== null && this.firstHitAt === undefined) this.firstHitAt = Date.now();
    return found;
  }
  async loaded() {
    return this.o.loaded ?? true;
  }
  refusedHost() {
    return this.o.refusedHost ?? null;
  }
  private born = Date.now();
  awayFor(): number | null {
    const { away } = this.o;
    const now = Date.now() - this.born;
    return away === undefined || now < away.fromMs || now >= (away.toMs ?? Infinity) ? null : now - away.fromMs;
  }
  resultsRequest(): ResultsRequest {
    const states = this.o.request ?? ['none'];
    return states[Math.min(Math.max(this.poll - 1, 0), states.length - 1)] ?? 'none';
  }
  async snapshot(_atOnce?: boolean) {
    const late = this.o.lateHtml;
    const isLate = late !== undefined && this.firstHitAt !== undefined && Date.now() - this.firstHitAt >= late.afterMs;
    return { html: isLate ? late.html : (this.o.html ?? ''), url: 'https://shop.test/s?q=x' };
  }
  dispose() {
    this.disposed = true;
  }
}

const parse = (html: string, url: string) => new JSDOM(html, { url }).window.document;
const run = (d: PageDriver, a: StoreAdapter = adapter, signal = new AbortController().signal, translate?: boolean) =>
  runStoreSearch(a, 'lcd', d, { timeoutMs: 15000, signal, parse, ...(translate === undefined ? {} : { translate }) });

async function settle<T>(promise: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(16000);
  return promise;
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('runStoreSearch', () => {
  it('names the address the page wanted to move to when it shows nothing itself', async () => {
    const outcome = await settle(run(new FakeDriver({ refusedHost: 'sklep.com.pl' })));
    expect(outcome?.status).toEqual({ kind: 'error', message: 'hurtownia przeniosła się na inny adres: sklep.com.pl' });
    const stuck = await settle(run(new FakeDriver({ refusedHost: 'sklep.com.pl', loaded: false })));
    expect(stuck?.status).toEqual(outcome?.status);
  });

  it('reads the results of a page whose advert wanted to go elsewhere', async () => {
    const d = new FakeDriver({ refusedHost: 'reklama.example', hits: ['.p'], html: '<a class="p">LCD</a>' });
    expect((await settle(run(d)))?.status).toMatchObject({ kind: 'ok', count: 1 });
  });

  it('asks to log in when the page stands on another site the user let it go to', async () => {
    const outcome = run(new FakeDriver({ away: { fromMs: 0 } }));
    await vi.advanceTimersByTimeAsync(3500);
    expect(await Promise.race([outcome, 'jeszcze szuka'])).toEqual({ status: { kind: 'login' }, products: [] });
    // Nor is such a page taken for one without results.
    const unsure = { ...adapter, loginCheck: 'none' as const, emptyUnsureAfterMs: 500 };
    expect((await settle(run(new FakeDriver({ away: { fromMs: 0 } }), unsure)))?.status).toEqual({ kind: 'login' });
    // Just arrived there as the time runs out.
    expect((await settle(run(new FakeDriver({ away: { fromMs: 14_500 }, loaded: false }))))?.status).toEqual({ kind: 'login' });
    expect((await settle(run(new FakeDriver({ startError: new LoginElsewhere() }))))?.status).toEqual({ kind: 'login' });
  });

  it('waits for a page that only passes through another site', async () => {
    const hits = [...Array<null>(9).fill(null), '.p'];
    const d = new FakeDriver({ away: { fromMs: 0, toMs: 2000 }, hits, html: '<a class="p">LCD</a>' });
    expect((await settle(run(d)))?.status).toMatchObject({ kind: 'ok', count: 1 });
  });

  it('starts the search the adapter describes', async () => {
    const d = new FakeDriver({ hits: ['.none'] });
    await settle(run(d));
    expect(d.started).toEqual({ kind: 'url', url: 'https://shop.test/s?q=lcd' });
  });

  it('opens nothing for a store that has to be taught again: closes the page and says so', async () => {
    const d = new FakeDriver({ hits: ['.p'], html: '<div class="p">A</div>' });
    const startSearch = vi.fn(adapter.startSearch);
    const start = vi.spyOn(d, 'start');
    const out = await settle(run(d, { ...adapter, needsReteach: true, startSearch }));
    expect(out).toEqual({ status: { kind: 'error', message: RETEACH_MESSAGE }, products: [] });
    expect(RETEACH_MESSAGE).toBe('naucz tę hurtownię od nowa');
    expect(start).not.toHaveBeenCalled();
    expect(startSearch).not.toHaveBeenCalled();
    expect(d.disposed).toBe(true);
  });

  it('says nothing about a store to be taught again once the search was cancelled', async () => {
    const d = new FakeDriver();
    const stop = new AbortController();
    stop.abort();
    expect(await run(d, { ...adapter, needsReteach: true }, stop.signal)).toBeNull();
    expect(d.disposed).toBe(true);
  });

  it('sends a Polish store the Polish word and reports the sent query', async () => {
    const d = new FakeDriver({ hits: ['.p'], html: '<div class="p">A</div>' });
    const out = await settle(run(d, { ...adapter, queryLang: 'pl' }));
    expect(d.started).toEqual({ kind: 'url', url: `https://shop.test/s?q=${encodeURIComponent('wyświetlacz')}` });
    expect(out?.status).toEqual({ kind: 'ok', count: 1, guest: true, sent: 'wyświetlacz' });
  });

  it('sends the query as typed when translation is off', async () => {
    const d = new FakeDriver({ hits: ['.none'] });
    const out = await settle(run(d, { ...adapter, queryLang: 'pl' }, undefined, false));
    expect(d.started).toEqual({ kind: 'url', url: 'https://shop.test/s?q=lcd' });
    expect(out?.status).toEqual({ kind: 'empty' });
  });

  it('reports the sent query on an empty result too', async () => {
    const d = new FakeDriver({ hits: ['.none'] });
    const out = await settle(run(d, { ...adapter, queryLang: 'pl' }));
    expect(out?.status).toEqual({ kind: 'empty', sent: 'wyświetlacz' });
  });

  it('reports the sent query on an unsure empty result', async () => {
    const d = new FakeDriver({ hits: [null] });
    const out = await settle(run(d, { ...adapter, queryLang: 'pl', emptyUnsureAfterMs: 1000 }));
    expect(out?.status).toEqual({ kind: 'empty', unsure: true, sent: 'wyświetlacz' });
  });

  it('sends the query unchanged and sets no sent when the store has no query language', async () => {
    const d = new FakeDriver({ hits: ['.p'], html: '<div class="p">A</div>' });
    const out = await settle(run(d));
    expect(d.started).toEqual({ kind: 'url', url: 'https://shop.test/s?q=lcd' });
    expect(out?.status).toEqual({ kind: 'ok', count: 1, guest: true });
  });

  it('sets no sent when the translation leaves the query as typed', async () => {
    const d = new FakeDriver({ hits: ['.none'] });
    const out = await settle(run(d, { ...adapter, queryLang: 'en' }));
    expect(out?.status).toEqual({ kind: 'empty' });
  });

  it('returns products as a guest when no logout marker is present', async () => {
    const d = new FakeDriver({ hits: [null, '.p'], html: '<div class="p">A</div><div class="p">B</div>' });
    const out = await settle(run(d));
    expect(out?.status).toEqual({ kind: 'ok', count: 2, guest: true });
    expect(out?.products.map((p) => p.title)).toEqual(['A', 'B']);
    expect(d.disposed).toBe(true);
  });

  it('lists a product once when the page renders it twice', async () => {
    const d = new FakeDriver({ hits: ['.p'], html: '<div class="p">A</div><div class="p">B</div><div class="p">A</div>' });
    const out = await settle(run(d));
    expect(out?.products.map((p) => p.title)).toEqual(['A', 'B']);
    expect(out?.status).toEqual({ kind: 'ok', count: 2, guest: true });
  });

  it('counts page loading time against the timeout', async () => {
    const d = new FakeDriver({ hits: [null], loaded: false, startMs: 10000 });
    const pending = run(d);
    await vi.advanceTimersByTimeAsync(15500);
    expect((await pending)?.status).toEqual({ kind: 'timeout' });
  });

  it('gives late-rendering cards a moment before reading the page', async () => {
    const d = new FakeDriver({
      hits: ['.p'],
      html: '<div class="p">A</div>',
      lateHtml: { afterMs: 400, html: '<div class="p">A</div><div class="p">B</div>' },
    });
    expect((await settle(run(d)))?.products.map((p) => p.title)).toEqual(['A', 'B']);
  });

  it('reports a logged-in session when the logout marker is present', async () => {
    const d = new FakeDriver({ hits: ['.p'], html: '<a class="logout"></a><div class="p">A</div>' });
    expect((await settle(run(d)))?.status).toEqual({ kind: 'ok', count: 1, guest: false });
  });

  it('waits for a logged-in marker the shop draws after the results', async () => {
    const d = new FakeDriver({
      hits: ['.p', null, '.logout'],
      html: '<div class="p">A</div>',
      lateHtml: { afterMs: 800, html: '<div class="p">A</div><a class="logout"></a>' },
    });
    const out = await settle(run(d, { ...adapter, loggedInWaitMs: 2000 }));
    expect(out?.status).toEqual({ kind: 'ok', count: 1, guest: false });
  });

  it('reports a guest once the logged-in marker wait runs out', async () => {
    const d = new FakeDriver({ hits: ['.p', null], html: '<div class="p">A</div>' });
    const out = await settle(run(d, { ...adapter, loggedInWaitMs: 2000 }));
    expect(out?.status).toEqual({ kind: 'ok', count: 1, guest: true });
  });

  it('does not wait for a logged-in marker unless the store asks for it', async () => {
    const d = new FakeDriver({
      hits: ['.p', '.logout'],
      html: '<div class="p">A</div>',
      lateHtml: { afterMs: 700, html: '<div class="p">A</div><a class="logout"></a>' },
    });
    expect((await settle(run(d)))?.status).toEqual({ kind: 'ok', count: 1, guest: true });
  });

  it('reports empty when the no-results marker shows', async () => {
    const out = await settle(run(new FakeDriver({ hits: ['.none'] })));
    expect(out).toEqual({ status: { kind: 'empty' }, products: [] });
  });

  it('reports login when the search lands on the login page', async () => {
    const out = await settle(run(new FakeDriver({ hits: ['#login'] })));
    expect(out?.status).toEqual({ kind: 'login' });
  });

  it('reports login when the store needs an account and the session is a guest', async () => {
    const d = new FakeDriver({ hits: ['.p'], html: '<div class="p">A</div>' });
    const out = await settle(run(d, { ...adapter, requiresLogin: true }));
    expect(out).toEqual({ status: { kind: 'login' }, products: [] });
  });

  it('reports login, not empty, when a login-only store shows a guest an empty catalogue', async () => {
    const d = new FakeDriver({ hits: ['.none'], html: '<p class="none">Brak wyników</p>' });
    const out = await settle(run(d, { ...adapter, requiresLogin: true }));
    expect(out).toEqual({ status: { kind: 'login' }, products: [] });
  });

  it('reports empty for a login-only store when the session is logged in', async () => {
    const d = new FakeDriver({ hits: ['.none'], html: '<a class="logout"></a><p class="none">Brak wyników</p>' });
    const out = await settle(run(d, { ...adapter, requiresLogin: true }));
    expect(out).toEqual({ status: { kind: 'empty' }, products: [] });
  });

  it('reports a challenge and keeps the page alive for the user', async () => {
    const d = new FakeDriver({ hits: ['#challenge-form'] });
    expect((await settle(run(d)))?.status).toEqual({ kind: 'challenge' });
    expect(d.disposed).toBe(false);
  });

  it('times out when the page never finishes loading', async () => {
    const d = new FakeDriver({ hits: [null], loaded: false });
    expect((await settle(run(d)))?.status).toEqual({ kind: 'timeout' });
    expect(d.disposed).toBe(true);
  });

  it('reports an unrecognized page when it loaded but shows no known marker', async () => {
    const d = new FakeDriver({ hits: [null], loaded: true });
    expect((await settle(run(d)))?.status).toEqual({ kind: 'error', message: 'nie rozpoznano strony' });
  });

  it('reports an unrecognized page when the results marker is there but nothing can be extracted', async () => {
    const d = new FakeDriver({ hits: ['.p'], html: '<p>redesigned</p>' });
    expect((await settle(run(d)))?.status).toEqual({ kind: 'error', message: 'nie rozpoznano strony' });
  });

  it('reports the error message when the page cannot be opened', async () => {
    const d = new FakeDriver({ startError: new Error('ERR_NAME_NOT_RESOLVED') });
    expect((await settle(run(d)))?.status).toEqual({ kind: 'error', message: 'ERR_NAME_NOT_RESOLVED' });
    expect(d.disposed).toBe(true);
  });

  it('returns null and disposes when cancelled mid-search', async () => {
    const d = new FakeDriver({ hits: [null], loaded: false });
    const c = new AbortController();
    const pending = run(d, adapter, c.signal);
    await vi.advanceTimersByTimeAsync(1000);
    c.abort();
    expect(await settle(pending)).toBeNull();
    expect(d.disposed).toBe(true);
  });
});

describe('a page that does not answer', () => {
  const never = () => new Promise<never>(() => undefined);
  const timed = async (d: PageDriver, a: StoreAdapter = adapter) => {
    const from = Date.now();
    const reports: TimeoutReport[] = [];
    const pending = runStoreSearch(a, 'lcd', d, { timeoutMs: 15000, signal: new AbortController().signal, parse, onTimeout: (r) => reports.push(r) });
    let took = 0;
    void pending.then(() => (took = Date.now() - from));
    await vi.advanceTimersByTimeAsync(60_000);
    if (took === 0) throw new Error('the search never ended');
    return { out: await pending, took, reports };
  };

  it('ends at the time limit, with its line in the log', async () => {
    const d = new FakeDriver();
    d.probe = never;
    d.snapshot = never;
    const { out, took, reports } = await timed(d);
    expect(out).toEqual({ status: { kind: 'timeout' }, products: [] });
    expect(took).toBeLessThanOrEqual(17_000);
    expect(reports).toEqual([{ storeId: 'test', stage: 'waiting', timeoutMs: 15000 }]);
    expect(d.disposed).toBe(true);
  });

  it.each([
    ['the first question', (d: FakeDriver) => (d.probe = never)],
    ['the reading of its results', (d: FakeDriver) => (d.snapshot = never)],
    ['the question about the login', (d: FakeDriver) => (d.probe = async (s) => (s.includes('.p') ? '.p' : never()))],
  ])('is closed at once when cancelled during %s', async (_what, silence) => {
    const d = new FakeDriver({ hits: ['.p'], html: '<div class="p">A</div>' });
    silence(d);
    const c = new AbortController();
    const done = vi.fn();
    void run(d, { ...adapter, loggedInWaitMs: 5000 }, c.signal).then(done);
    await vi.advanceTimersByTimeAsync(1500);
    expect([d.disposed, done.mock.calls]).toEqual([false, []]);
    c.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect([d.disposed, done.mock.calls]).toEqual([true, [[null]]]);
  });

  it('is asked once more, without waiting for the rest of it to load, when its time is up', async () => {
    const d = new FakeDriver({ html: '<div class="p">A</div>', loaded: false });
    d.probe = async (_s, atOnce) => (atOnce ? '.p' : never());
    d.snapshot = async (atOnce) => (atOnce ? { html: '<div class="p">A</div>', url: 'https://shop.test/s' } : never());
    const { out, took } = await timed(d);
    expect(out?.status).toEqual({ kind: 'ok', count: 1, guest: true });
    expect(took).toBeLessThanOrEqual(17_000);
  });

  it('gets some time to be read when its results came just before the limit', async () => {
    const d = new FakeDriver({ html: '<div class="p">A</div>' });
    const from = Date.now();
    d.probe = async () => (Date.now() - from >= 14_800 ? '.p' : null);
    d.snapshot = async () => {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return { html: '<div class="p">A</div>', url: 'https://shop.test/s' };
    };
    expect((await timed(d)).out?.status).toMatchObject({ kind: 'ok', count: 1 });
  });

  it('runs out of time when the question about the login is the one left open', async () => {
    const d = new FakeDriver();
    d.probe = async (s) => (s.includes('.logout') ? never() : null);
    const { out, reports } = await timed(d, { ...adapter, requiresLogin: true, emptyUnsureAfterMs: 4000 });
    expect(out?.status).toEqual({ kind: 'timeout' });
    expect(reports).toHaveLength(1);
  });

  it('is no guest and no empty page as long as it has not answered', async () => {
    const d = new FakeDriver();
    // The driver gives up on an answer after a while; such a page does not count as loaded.
    let silent = false;
    let asked = 0;
    d.probe = async (s) => {
      const aboutLogin = s.includes('.logout');
      silent = aboutLogin && (asked += 1) === 1;
      return aboutLogin && !silent ? '.logout' : null;
    };
    d.loaded = async () => !silent;
    const store = { ...adapter, requiresLogin: true, emptyUnsureAfterMs: 4000 };
    expect((await timed(d, store)).out?.status).toEqual({ kind: 'empty', unsure: true });
  });
});

describe('runStoreSearch for user-added stores', () => {
  const cards = '<div class="p">A</div>';

  it("loginCheck 'none': ok as non-guest, no login note, loggedIn never probed or awaited", async () => {
    const probed: string[][] = [];
    const d = new FakeDriver({ hits: ['.p'], html: cards });
    const orig = d.probe.bind(d);
    d.probe = async (s) => {
      probed.push(s);
      return orig(s);
    };
    const out = await settle(run(d, { ...adapter, loginCheck: 'none', loggedInWaitMs: 2000, selectors: { ...adapter.selectors, loggedIn: ':not(*)' } }));
    expect(out?.status).toEqual({ kind: 'ok', count: 1, guest: false });
    expect(probed.flat()).not.toContain(':not(*)');
  });

  it("loginCheck 'unknown': ok as non-guest with login unchecked", async () => {
    const d = new FakeDriver({ hits: ['.p'], html: cards });
    const out = await settle(run(d, { ...adapter, requiresLogin: true, loginCheck: 'unknown' }));
    expect(out?.status).toEqual({ kind: 'ok', count: 1, guest: false, login: 'unchecked' });
  });

  it('reports unsure-empty when the page loaded and nothing showed for emptyUnsureAfterMs', async () => {
    const d = new FakeDriver({ hits: [null], loaded: true });
    const out = await settle(run(d, { ...adapter, emptyUnsureAfterMs: 4000 }));
    expect(out).toEqual({ status: { kind: 'empty', unsure: true }, products: [] });
    expect(d.disposed).toBe(true);
  });

  it('reports unsure-empty not earlier than emptyUnsureAfterMs', async () => {
    const d = new FakeDriver({ hits: [null], loaded: true });
    const pending = run(d, { ...adapter, emptyUnsureAfterMs: 4000 });
    let done = false;
    void pending.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(3000);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(done).toBe(true);
  });

  describe('timeout report', () => {
    const reported = (d: PageDriver, onTimeout: (r: TimeoutReport) => void) =>
      runStoreSearch(adapter, 'lcd', d, { timeoutMs: 15000, signal: new AbortController().signal, parse, onTimeout });

    it('says the page never started when loading used up the whole limit', async () => {
      const reports: TimeoutReport[] = [];
      const pending = reported(new FakeDriver({ startMs: 60000 }), (r) => reports.push(r));
      await vi.advanceTimersByTimeAsync(15500);
      expect((await pending)?.status).toEqual({ kind: 'timeout' });
      expect(reports).toEqual([
        { storeId: 'test', stage: 'start', timeoutMs: 15000 },
      ]);
    });

    it('says what the page held when it arrived but kept loading without results', async () => {
      const reports: TimeoutReport[] = [];
      const d = new FakeDriver({ hits: [null], loaded: false, html: '<p>wait</p>' });
      expect((await settle(reported(d, (r) => reports.push(r))))?.status).toEqual({ kind: 'timeout' });
      expect(reports).toEqual([
        {
          storeId: 'test',
          stage: 'waiting',
          timeoutMs: 15000,
          onStore: true,
          htmlLength: 11,
        },
      ]);
    });

    it('says when the page that kept loading was not the store\'s', async () => {
      const reports: TimeoutReport[] = [];
      const d = new FakeDriver({ hits: [null], loaded: false });
      d.snapshot = async () => ({ html: 'x', url: 'https://konto.test/login?back=lcd' });
      await settle(reported(d, (r) => reports.push(r)));
      expect(reports).toEqual([{ storeId: 'test', stage: 'waiting', timeoutMs: 15000, onStore: false, htmlLength: 1 }]);
    });

    it('still reports, without page details, when the page cannot be read', async () => {
      const reports: TimeoutReport[] = [];
      const d = new FakeDriver({ hits: [null], loaded: false });
      d.snapshot = () => new Promise(() => undefined);
      const pending = reported(d, (r) => reports.push(r));
      await vi.advanceTimersByTimeAsync(20000);
      expect((await pending)?.status).toEqual({ kind: 'timeout' });
      expect(reports.map((r) => [r.stage, r.onStore, r.htmlLength])).toEqual([['waiting', undefined, undefined]]);
    });

    it('keeps the timeout status when writing the report fails', async () => {
      const d = new FakeDriver({ hits: [null], loaded: false });
      const out = await settle(reported(d, () => { throw new Error('disk full'); }));
      expect(out?.status).toEqual({ kind: 'timeout' });
    });

    it('reports nothing for a search that ends any other way', async () => {
      const reports: TimeoutReport[] = [];
      await settle(reported(new FakeDriver({ hits: ['.none'] }), (r) => reports.push(r)));
      await settle(reported(new FakeDriver({ hits: [null], loaded: true }), (r) => reports.push(r)));
      expect(reports).toEqual([]);
    });
  });

  it('reports login when a login-only store shows nothing and no logged-in marker', async () => {
    const d = new FakeDriver({ hits: [null], loaded: true });
    const out = await settle(run(d, { ...adapter, requiresLogin: true, emptyUnsureAfterMs: 4000 }));
    expect(out?.status).toEqual({ kind: 'login' });
  });

  it('keeps waiting while the page is still loading, then times out', async () => {
    const d = new FakeDriver({ hits: [null], loaded: false });
    const out = await settle(run(d, { ...adapter, emptyUnsureAfterMs: 4000 }));
    expect(out?.status).toEqual({ kind: 'timeout' });
  });

  it('without emptyUnsureAfterMs and an empty selector, an unknown page is unrecognized after the limit', async () => {
    const { empty: _e, ...selectors } = adapter.selectors;
    void _e;
    const d = new FakeDriver({ hits: [null], loaded: true });
    const out = await settle(run(d, { ...adapter, selectors }));
    expect(out?.status).toEqual({ kind: 'error', message: 'nie rozpoznano strony' });
  });

  const tenCards = (withPrice: number) => ({
    ...adapter,
    expectedPriceRate: 0.9,
    extract: (doc: Document) =>
      [...doc.querySelectorAll('.p')].map((el, i) => ({
        storeId: 'test',
        title: el.textContent ?? '',
        price: i < withPrice ? parsePrice('10,00 zł', { currency: 'PLN', vatMode: 'netto' }) : { amount: null, currency: 'PLN', vatMode: 'netto' },
        availabilityText: '',
        inStock: null,
        url: 'https://shop.test/p/' + i,
      })),
  }) as StoreAdapter;
  const ten = Array.from({ length: 10 }, (_, i) => `<div class="p">${i}</div>`).join('');

  it('flags priceDoubt when the share of priced products is under half the expected rate', async () => {
    const out = await settle(run(new FakeDriver({ hits: ['.p'], html: ten }), tenCards(4)));
    expect(out?.status).toEqual({ kind: 'ok', count: 10, guest: true, priceDoubt: true });
  });

  it('does not flag priceDoubt at half the expected rate or above', async () => {
    const out = await settle(run(new FakeDriver({ hits: ['.p'], html: ten }), tenCards(5)));
    expect(out?.status).toEqual({ kind: 'ok', count: 10, guest: true });
  });

  it('never flags priceDoubt without expectedPriceRate', async () => {
    const { expectedPriceRate: _r, ...a } = tenCards(0);
    void _r;
    const out = await settle(run(new FakeDriver({ hits: ['.p'], html: ten }), a));
    expect(out?.status).toEqual({ kind: 'ok', count: 10, guest: true });
  });
});

describe('readingInDoubt', () => {
  it('is true for an unrecognised page and for a doubtful price reading', () => {
    expect(readingInDoubt({ kind: 'error', message: 'nie rozpoznano strony' })).toBe(true);
    expect(readingInDoubt({ kind: 'ok', count: 3, guest: false, priceDoubt: true })).toBe(true);
  });
  it('is true for a store that has to be taught again', () => {
    expect(readingInDoubt({ kind: 'error', message: RETEACH_MESSAGE })).toBe(true);
  });
  it('is false for every other state', () => {
    expect(readingInDoubt(undefined)).toBe(false);
    expect(readingInDoubt({ kind: 'error', message: 'coś innego' })).toBe(false);
    expect(readingInDoubt({ kind: 'ok', count: 3, guest: false })).toBe(false);
    expect(readingInDoubt({ kind: 'login' })).toBe(false);
    expect(readingInDoubt({ kind: 'timeout' })).toBe(false);
  });
});

describe('statusLabel', () => {
  it.each([
    [{ kind: 'ok', count: 4, guest: false, login: 'unchecked' }, '✓ 4 · logowanie niesprawdzane'],
    [{ kind: 'ok', count: 4, guest: false, priceDoubt: true }, '✓ 4 · odczyt cen niepewny — naucz od nowa'],
    [
      { kind: 'ok', count: 4, guest: false, login: 'unchecked', priceDoubt: true },
      '✓ 4 · logowanie niesprawdzane · odczyt cen niepewny — naucz od nowa',
    ],
    [{ kind: 'empty', unsure: true }, 'nic nie znaleziono albo strona się zmieniła'],
    [{ kind: 'ok', count: 12, guest: false, sent: 'wyświetlacz iphone 13' }, '✓ 12 · szukano: „wyświetlacz iphone 13”'],
    [{ kind: 'empty', sent: 'wyświetlacz iphone 13' }, 'brak wyników · szukano: „wyświetlacz iphone 13”'],
    [
      { kind: 'ok', count: 3, guest: true, priceDoubt: true, sent: 'x' },
      '✓ 3 · ceny bez logowania · odczyt cen niepewny — naucz od nowa · szukano: „x”',
    ],
  ] as const)('labels %j as %s', (status, label) => {
    expect(statusLabel(status)).toBe(label);
  });

  it.each([
    [{ kind: 'queued' }, 'w kolejce'],
    [{ kind: 'searching' }, 'szuka…'],
    [{ kind: 'ok', count: 12, guest: false }, '✓ 12'],
    [{ kind: 'ok', count: 3, guest: true }, '✓ 3 · ceny bez logowania'],
    [{ kind: 'empty' }, 'brak wyników'],
    [{ kind: 'login' }, 'zaloguj'],
    [{ kind: 'challenge' }, 'wymaga weryfikacji'],
    [{ kind: 'error', message: 'nie rozpoznano strony' }, 'błąd: nie rozpoznano strony'],
    [{ kind: 'timeout' }, 'przekroczono czas'],
  ] as const)('labels %j as %s', (status, label) => {
    expect(statusLabel(status)).toBe(label);
  });
});

describe('statusLabel for a supported store', () => {
  it('says the store changed its page instead of "naucz od nowa"', () => {
    expect(statusLabel({ kind: 'ok', count: 4, guest: false, priceDoubt: true }, { supported: true })).toBe(
      '✓ 4 · odczyt niepewny — hurtownia zmieniła stronę',
    );
    expect(statusLabel({ kind: 'ok', count: 4, guest: false, priceDoubt: true, sent: 'x' }, { supported: true })).toBe(
      '✓ 4 · odczyt niepewny — hurtownia zmieniła stronę · szukano: „x”',
    );
  });
  it('leaves other statuses alone', () => {
    expect(statusLabel({ kind: 'ok', count: 4, guest: false }, { supported: true })).toBe('✓ 4');
    expect(statusLabel({ kind: 'queued' }, { supported: true })).toBe('w kolejce');
    expect(statusLabel({ kind: 'ok', count: 4, guest: false, priceDoubt: true }, { supported: false })).toBe('✓ 4 · odczyt cen niepewny — naucz od nowa');
  });
});

describe('a shop that fetches its results after the page has loaded', () => {
  const NO_ANSWER = { kind: 'error', message: 'hurtownia nie odpowiedziała' };

  it('has run out of time, not changed its page, when the results are still on their way', async () => {
    const reports: TimeoutReport[] = [];
    const d = new FakeDriver({ request: ['pending'] });
    const out = await settle(
      runStoreSearch(adapter, 'lcd', d, { timeoutMs: 15000, signal: new AbortController().signal, parse, onTimeout: (r) => reports.push(r) }),
    );
    expect(out?.status).toEqual({ kind: 'timeout' });
    expect(reports).toMatchObject([{ stage: 'waiting' }]);
  });

  it('did not answer when the request failed, although the page says there is nothing', async () => {
    const out = await settle(run(new FakeDriver({ hits: ['.none'], request: ['failed'] })));
    expect(out?.status).toEqual(NO_ANSWER);
    expect(readingInDoubt(out?.status)).toBe(false);
  });

  it('did not answer when the request failed and the page shows nothing at all', async () => {
    expect((await settle(run(new FakeDriver({ request: ['failed'] }))))?.status).toEqual(NO_ANSWER);
  });

  it('is not believed to have nothing before the answer has come', async () => {
    const early = new FakeDriver({ hits: ['.none', '.none', '.p'], request: ['pending', 'pending', 'done'], html: '<a class="p">LCD</a>' });
    expect((await settle(run(early)))?.status).toMatchObject({ kind: 'ok', count: 1 });
    const never = new FakeDriver({ hits: ['.none'], request: ['pending'] });
    expect((await settle(run(never)))?.status).toEqual({ kind: 'timeout' });
  });

  it('has nothing when the answer came and the page says so', async () => {
    expect((await settle(run(new FakeDriver({ hits: ['.none'], request: ['done'] }))))?.status).toEqual({ kind: 'empty' });
  });

  it('has changed its page when the answer came and nothing on it is known', async () => {
    expect((await settle(run(new FakeDriver({ request: ['done'] }))))?.status).toEqual({ kind: 'error', message: 'nie rozpoznano strony' });
  });
});
