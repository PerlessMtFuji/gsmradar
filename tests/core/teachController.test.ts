import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { marcell } from '../../src/adapters/marcell';
import type { SearchStart } from '../../src/core/adapter';
import { adapterFromRecipe } from '../../src/core/recipeAdapter';
import { sanitizeRecipes } from '../../src/core/recipeStore';
import { NONSENSE_QUERY, type SearchObservation } from '../../src/core/teachChecks';
import {
  NOTE_NO_AVAILABILITY,
  NOTE_NO_EMPTY_MARKER,
  NOTE_NO_LOGIN_MARKER,
  NOTE_VAT_UNKNOWN,
  type TeachDeps,
  type TeachPage,
  createTeachController,
} from '../../src/core/teachController';
import {
  MSG_ALREADY_KNOWN,
  MSG_LOAD_FAILED,
  MSG_NO_RESULTS_SEARCH,
  MSG_PICK_AGAIN,
  MSG_PICK_PRICE,
  MSG_POPULAR_PHRASE,
  type TeachState,
} from '../../src/core/teachFlow';
import type { StoreRecipe } from '../../src/shared/recipe';

const FX = 'tests/fixtures';
/** Guessing over whole saved store pages takes a second or two per trial; more when the suite runs in parallel. */
const SLOW = 20_000;
const file = (p: string): string => readFileSync(`${FX}/${p}`, 'utf8');
const parse = (html: string, url: string): Document => new JSDOM(html, { url }).window.document;

const probe = parse('<!doctype html><html><body></body></html>', 'https://example.pl/');
const isSelector = (s: string): boolean => {
  try {
    probe.querySelector(s);
    return true;
  } catch {
    return false;
  }
};

interface Shown { html: string; url: string }
type Outcome = 'results' | 'nothing' | 'challenge';
type Mark = { card: string; fields: string[] } | null;

interface FakeOptions {
  title?: string;
  observation: Omit<SearchObservation, 'resultUrl'> | null;
  /** What the store shows for a search the program starts. */
  route: (start: SearchStart) => { shown: Shown; outcome: Outcome };
  /** Stamps `data-wc-pick="1"` like a click would; called with the page and the pick's number (1, 2...). */
  onPick?: (doc: Document, n: number) => void;
  /** Where the store sends a loaded address (a redirect); the address itself when not set. */
  redirect?: (url: string) => string;
  /** Another site the store wants to go to from a loaded address; the page is not let through. */
  movedTo?: (url: string) => string | undefined;
}

type PickResult = boolean | 'superseded';

/** A store page that serves saved files. */
class FakePage implements TeachPage {
  log: string[] = [];
  shown: Shown = { html: '<html><body></body></html>', url: 'about:blank' };
  marks: Mark[] = [];
  starts: SearchStart[] = [];
  searchOpts: Array<{ settleMs: number } | undefined> = [];
  watching = false;
  picks = 0;
  failLoad = false;
  failSnapshot = false;
  /** Holds `watchSearch` until it resolves, like a page still setting up its listeners. */
  watchGate: Promise<void> = Promise.resolve();
  /** When set, every pick waits until the test settles it through `held` (a click, an Esc, a later pick...). */
  holdPicks = false;
  held: Array<(r: PickResult) => void> = [];

  constructor(private o: FakeOptions) {}

  async load(url: string): ReturnType<TeachPage['load']> {
    this.log.push(`load ${url}`);
    if (this.failLoad) throw new Error('net::ERR_NAME_NOT_RESOLVED');
    const movedTo = this.o.movedTo?.(url);
    if (movedTo) return { ok: false, title: '', movedTo };
    const final = this.o.redirect?.(url) ?? url;
    this.shown = { html: '<html><head><title>x</title></head><body><a href="/konto">Konto</a></body></html>', url: final };
    return { ok: true, title: this.o.title ?? '', url: final };
  }
  async snapshot() {
    if (this.failSnapshot) throw new Error('gone');
    return { ...this.shown };
  }
  async watchSearch() {
    this.log.push('watch');
    await this.watchGate;
    this.watching = true;
  }
  async stopWatch() {
    this.log.push('stop');
    const was = this.watching;
    this.watching = false;
    return was ? this.o.observation : null;
  }
  async search(start: SearchStart, _card: string, _timeoutMs: number, opts?: { settleMs: number }) {
    this.log.push('search');
    this.starts.push(start);
    this.searchOpts.push(opts);
    const r = this.o.route(start);
    this.shown = r.shown;
    return r.outcome;
  }
  async highlight(mark: Mark) {
    this.marks.push(mark);
  }
  async pick(): Promise<PickResult> {
    const n = ++this.picks;
    const r = this.holdPicks ? await new Promise<PickResult>((resolve) => this.held.push(resolve)) : true;
    if (r !== true) return r;
    const doc = parse(this.shown.html, this.shown.url);
    doc.querySelectorAll('[data-wc-pick]').forEach((e) => e.removeAttribute('data-wc-pick'));
    this.o.onPick?.(doc, n);
    this.shown = { html: doc.documentElement.outerHTML, url: this.shown.url };
    return true;
  }
  async stopPick() {
    this.log.push('stop-pick');
  }
}

const startUrl = (s: SearchStart): string => (s.kind === 'url' ? s.url : `${s.url}#${s.query}`);

function setup(o: FakeOptions, extra: Partial<TeachDeps> = {}) {
  const page = new FakePage(o);
  const states: TeachState[] = [];
  // Every recipe the controller saves must survive the next start, where stores.json is read back.
  const upsert = vi.fn<(r: StoreRecipe) => boolean>((r) => {
    expect(sanitizeRecipes([r], isSelector)).toEqual([r]);
    return true;
  });
  const onDiscard = vi.fn<(id: string | null, reteach: boolean) => void>();
  const guestSearch = vi.fn<TeachDeps['guestSearch']>(async () => null);
  const deps: TeachDeps = {
    page,
    guestSearch,
    parse,
    isSelector,
    registry: { hasHost: () => false, upsert },
    preferVat: 'brutto',
    now: () => new Date('2026-12-09T10:00:00Z'),
    onState: (s) => states.push(s),
    onDiscard,
    saveDiagnostics: vi.fn(),
    timing: { challengePollMs: 1, challengeTimeoutMs: 1000, wait: async () => {} },
    ...extra,
  };
  const last = (): TeachState => states[states.length - 1]!;
  return { page, states, upsert, onDiscard, guestSearch, deps, last };
}

// ---------------------------------------------------------------------------------------------------------
// Mar-Cell

const MC_HOME = 'https://mar-cell.pl/';
const MC_RESULTS: Shown = {
  html: file('marcell/lcd-iphone-13.html'),
  url: 'https://mar-cell.pl/szukaj?controller=search&s=lcd+iphone+13',
};
const MC_EMPTY = file('marcell/empty.html');

const marcellOptions = (over: Partial<FakeOptions> = {}): FakeOptions => ({
  title: '  Mar-Cell – części GSM  ',
  observation: { query: 'lcd iphone 13', pageUrl: MC_HOME, inputSelector: 'input[name="s"]' },
  route: (start) => {
    const url = startUrl(start);
    return url.includes(NONSENSE_QUERY)
      ? { shown: { html: MC_EMPTY, url }, outcome: 'nothing' }
      : { shown: { html: MC_RESULTS.html, url }, outcome: 'results' };
  },
  ...over,
});

/** Address → logged in → the user's search shows Mar-Cell results → the guess. */
async function toFirstConfirm(t: ReturnType<typeof setup>, send: (e: Parameters<ReturnType<typeof createTeachController>['send']>[0]) => Promise<void>) {
  await send({ type: 'address', text: 'mar-cell.pl' });
  await send({ type: 'logged-in' });
  t.page.shown = { ...MC_RESULTS };
  await send({ type: 'results-visible' });
}

describe('createTeachController — Mar-Cell', { timeout: SLOW }, () => {
  it('runs the whole happy path and saves a recipe that reads like the built-in adapter', async () => {
    const t = setup(marcellOptions());
    t.guestSearch.mockImplementation(async (start) => ({ html: MC_RESULTS.html, url: startUrl(start) }));
    const c = createTeachController(t.deps, { kind: 'new' });

    await toFirstConfirm(t, c.send);
    const expected = marcell.extract(parse(MC_RESULTS.html, MC_RESULTS.url), MC_RESULTS.url)[0]!;
    expect(t.last().step).toBe('confirm');
    expect(t.last().name).toBe('Mar-Cell – części GSM');
    expect(t.last().reading?.title).toBe(expected.title);
    expect(t.last().reading?.priceText).toBe(expected.price.text);
    expect(t.last().ask).toEqual({ amountText: expected.price.text, labelled: 'brutto', needCurrency: false });

    await c.send({ type: 'yes' });
    expect(t.last().step).toBe('vat');
    await c.send({ type: 'vat', mode: 'brutto' });
    expect(t.last().step).toBe('phrase2');
    await c.send({ type: 'phrase2', text: 'bateria' });
    expect(t.last().step).toBe('confirm');
    expect(t.last().run).toBe(2);
    await c.send({ type: 'yes' });
    expect(t.last().step).toBe('summary');
    expect(t.last().busy).toBe(false);
    expect(t.last().notes).toContain(NOTE_NO_LOGIN_MARKER);
    // Mar-Cell marks only the products it does not have ("brak"); that badge is read.
    expect(t.last().notes).not.toContain(NOTE_NO_AVAILABILITY);
    expect(t.last().notes).not.toContain(NOTE_VAT_UNKNOWN);
    // Both runs' product counts, as confirmed, and the VAT choice.
    const confirmed = (run: 1 | 2) => t.states.filter((s) => s.step === 'confirm' && s.run === run && s.reading).at(-1)?.reading?.count;
    expect(confirmed(1)).toBeGreaterThanOrEqual(3);
    expect(t.last().summary).toEqual({ run1: confirmed(1), run2: confirmed(2), vatMode: 'brutto' });

    // The guest check used the first search, as a guest would run it.
    expect(t.guestSearch).toHaveBeenCalledTimes(1);
    expect(startUrl(t.guestSearch.mock.calls[0]![0])).toBe('https://mar-cell.pl/szukaj?controller=search&s=lcd%20iphone%2013');
    // The nonsense phrase was searched for the "no results" check, waiting only for the page to settle
    // (no card will come); the real searches wait for the cards.
    const nonsense = t.page.starts.findIndex((s) => startUrl(s).includes(NONSENSE_QUERY));
    expect(nonsense).toBeGreaterThan(-1);
    expect(t.page.searchOpts[nonsense]).toEqual({ settleMs: 3000 });
    expect(t.page.searchOpts.filter((o) => o === undefined)).toHaveLength(t.page.starts.length - 1);

    await c.send({ type: 'save' });
    expect(t.upsert).toHaveBeenCalledTimes(1);
    const r = t.upsert.mock.calls[0]![0];
    expect(sanitizeRecipes([r], isSelector)).toEqual([r]);
    expect(r.id).toBe('u-mar-cell-pl');
    expect(r.homeUrl).toBe(MC_HOME);
    expect(r.name).toBe('Mar-Cell – części GSM');
    expect(r.taughtAt).toBe('2026-12-09T10:00:00.000Z');
    expect(r.vatMode).toBe('brutto');
    expect(r.currency).toBe('PLN');
    expect(r.priceRate).toBeGreaterThanOrEqual(0.8);
    expect(r.login).toEqual({ mode: 'unknown' });
    expect(r.search).toEqual({ kind: 'url', template: 'https://mar-cell.pl/szukaj?controller=search&s={query}' });
    // Neither phrase is kept in the recipe.
    expect(JSON.stringify(r)).not.toMatch(/lcd|iphone|bateria/i);

    const doc = parse(MC_RESULTS.html, MC_RESULTS.url);
    const mine = adapterFromRecipe(r).extract(doc, MC_RESULTS.url).map((p) => p.url);
    expect(mine).toEqual(marcell.extract(doc, MC_RESULTS.url).map((p) => p.url));

    expect(t.last().step).toBe('done');
    expect(t.page.marks[t.page.marks.length - 1]).toBeNull();
    expect(t.onDiscard).not.toHaveBeenCalled();
  });

  it('highlights the card, name and price on every way into confirm, and clears it on cancel', async () => {
    const t = setup(marcellOptions());
    const c = createTeachController(t.deps, { kind: 'new' });
    await toFirstConfirm(t, c.send);
    expect(t.page.marks).toHaveLength(1);
    const mark = t.page.marks[0]!;
    expect(mark).not.toBeNull();
    const doc = parse(MC_RESULTS.html, MC_RESULTS.url);
    const first = doc.querySelector(mark!.card)!;
    expect(first.querySelector(mark!.fields[0]!)?.textContent?.trim()).toBe(t.last().reading!.title);
    expect(first.querySelector(mark!.fields[1]!)?.textContent?.replace(/\s+/g, ' ').trim()).toBe(t.last().reading!.priceText);
    // The third is the "brak" badge, which the first product may not have.
    expect(mark!.fields).toHaveLength(3);

    await c.send({ type: 'yes' });
    await c.send({ type: 'vat', mode: 'brutto' });
    await c.send({ type: 'phrase2', text: 'bateria' });
    expect(t.page.marks).toHaveLength(2);
    expect(t.page.marks[1]).toEqual(mark);

    await c.send({ type: 'cancel' });
    expect(t.page.marks[t.page.marks.length - 1]).toBeNull();
    expect(t.onDiscard).toHaveBeenCalledWith('u-mar-cell-pl', false);
    expect(t.upsert).not.toHaveBeenCalled();
  });

  it('offers the next price, then lets the user point at a price', async () => {
    const t = setup(
      marcellOptions({
        onPick: (doc) => {
          // A click on the netto price of the first product.
          doc.querySelector('article.product-miniature .pricenetto')!.setAttribute('data-wc-pick', '1');
        },
      }),
    );
    const c = createTeachController(t.deps, { kind: 'new' });
    await toFirstConfirm(t, c.send);
    expect(t.last().reading?.priceText).toMatch(/brutto/);

    await c.send({ type: 'no' });
    await c.send({ type: 'fix', target: 'price' });
    expect(t.last().step).toBe('confirm');
    expect(t.last().proposal).toBe(true);
    expect(t.last().reading?.priceText).toMatch(/netto/);

    // The list is not started again: the only other price was shown, so the user points.
    await c.send({ type: 'no' });
    await c.send({ type: 'fix', target: 'price' });
    expect(t.page.picks).toBe(1);
    expect(t.last().step).toBe('confirm');
    expect(t.last().proposal).toBeUndefined();
    expect(t.last().reading?.priceText).toMatch(/^cena netto: 145[.,]53/);
    expect(t.last().ask?.labelled).toBe('netto');
    expect(t.page.marks).toHaveLength(3);
    expect(t.page.marks[2]!.fields[1]).toMatch(/pricenetto/);
  });

  it('builds the product list from two pointed names', async () => {
    const t = setup(
      marcellOptions({
        onPick: (doc, n) => {
          const titles = doc.querySelectorAll('article.product-miniature .product-title a');
          titles[n - 1]!.setAttribute('data-wc-pick', '1');
        },
      }),
    );
    const c = createTeachController(t.deps, { kind: 'new' });
    await toFirstConfirm(t, c.send);
    const before = t.last().reading;
    await c.send({ type: 'no' });
    await c.send({ type: 'fix', target: 'cards' });
    expect(t.page.picks).toBe(2);
    expect(t.last().step).toBe('confirm');
    expect(t.last().reading?.title).toBe(before?.title);
    expect(t.last().reading?.priceText).toBe(before?.priceText);
  });

  it('puts the store name from the host when the page has no title', async () => {
    const t = setup(marcellOptions({ title: '   ' }));
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'https://www.mar-cell.pl/sklep' });
    expect(t.last().name).toBe('mar-cell.pl');
  });

  it('refuses a store that is already known', async () => {
    const t = setup(marcellOptions(), { registry: { hasHost: () => true, upsert: vi.fn() } });
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'mar-cell.pl' });
    expect(t.last().step).toBe('address');
    expect(t.last().message).toBe(MSG_ALREADY_KNOWN);
    expect(t.last().busy).toBe(false);
  });

  it('turns a failed load into a message, not a busy wizard', async () => {
    const t = setup(marcellOptions());
    t.page.failLoad = true;
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'mar-cell.pl' });
    expect(t.last()).toMatchObject({ step: 'address', busy: false, message: MSG_LOAD_FAILED });
  });

  it('turns a failed snapshot into "no results" and watches the next search', async () => {
    const t = setup(marcellOptions());
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'mar-cell.pl' });
    await c.send({ type: 'logged-in' });
    t.page.failSnapshot = true;
    await c.send({ type: 'results-visible' });
    expect(t.last()).toMatchObject({ step: 'search', busy: false, message: MSG_NO_RESULTS_SEARCH });
    expect(t.page.watching).toBe(true);
  });

  it('asks for a more popular part when the list is short, restarting the watch', async () => {
    const t = setup(marcellOptions());
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'mar-cell.pl' });
    await c.send({ type: 'logged-in' });
    const doc = parse(MC_RESULTS.html, MC_RESULTS.url);
    [...doc.querySelectorAll('article.product-miniature')].slice(2).forEach((a) => a.remove());
    t.page.shown = { html: doc.documentElement.outerHTML, url: MC_RESULTS.url };
    await c.send({ type: 'results-visible' });
    expect(t.last()).toMatchObject({ step: 'search', busy: false, message: MSG_POPULAR_PHRASE });
    expect(t.page.log.filter((l) => l === 'watch' || l === 'stop')).toEqual(['watch', 'stop', 'watch']);
    expect(t.page.watching).toBe(true);
  });

  it('waits out a verification and goes on once the results show', async () => {
    let solved = false;
    const challengePage = '<html><body><form id="challenge-form"></form></body></html>';
    const t = setup(
      marcellOptions({
        route: (start) => {
          const url = startUrl(start);
          if (!solved) return { shown: { html: challengePage, url }, outcome: 'challenge' };
          return { shown: { html: MC_RESULTS.html, url }, outcome: 'results' };
        },
      }),
    );
    let polls = 0;
    t.deps.timing = {
      challengePollMs: 1,
      challengeTimeoutMs: 1000,
      wait: async () => {
        polls++;
        if (polls === 3) {
          solved = true;
          t.page.shown = { html: MC_RESULTS.html, url: t.page.shown.url };
        }
      },
    };
    const c = createTeachController(t.deps, { kind: 'new' });
    await toFirstConfirm(t, c.send);
    await c.send({ type: 'yes' });
    await c.send({ type: 'vat', mode: 'brutto' });
    await c.send({ type: 'phrase2', text: 'bateria' });
    const on = t.states.findIndex((s) => s.challenge);
    expect(on).toBeGreaterThan(-1);
    const off = t.states.findIndex((s, i) => i > on && !s.challenge);
    expect(off).toBeGreaterThan(on);
    expect(t.last()).toMatchObject({ step: 'confirm', run: 2, busy: false, challenge: false });
  });

  it('gives up waiting for a verification after the time limit', async () => {
    const t = setup(
      marcellOptions({
        route: (start) => ({ shown: { html: '<html><body><div id="challenge-running"></div></body></html>', url: startUrl(start) }, outcome: 'challenge' }),
      }),
    );
    let clock = 0;
    t.deps.now = () => new Date((clock += 10));
    t.deps.timing = { challengePollMs: 10, challengeTimeoutMs: 50, wait: async () => {} };
    const c = createTeachController(t.deps, { kind: 'new' });
    await toFirstConfirm(t, c.send);
    await c.send({ type: 'yes' });
    await c.send({ type: 'vat', mode: 'brutto' });
    await c.send({ type: 'phrase2', text: 'bateria' });
    expect(t.last()).toMatchObject({ step: 'phrase2', busy: false, challenge: false });
  });

  it('records no-login stores without a guest check', async () => {
    const t = setup(marcellOptions());
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'mar-cell.pl' });
    await c.send({ type: 'no-login' });
    t.page.shown = { ...MC_RESULTS };
    await c.send({ type: 'results-visible' });
    await c.send({ type: 'yes' });
    await c.send({ type: 'vat', mode: 'nieznane' });
    await c.send({ type: 'phrase2', text: 'bateria' });
    await c.send({ type: 'yes' });
    expect(t.guestSearch).not.toHaveBeenCalled();
    expect(t.last().notes).toContain(NOTE_VAT_UNKNOWN);
    expect(t.last().summary?.vatMode).toBe('nieznane');
    expect(t.last().notes).not.toContain(NOTE_NO_LOGIN_MARKER);
    await c.send({ type: 'save' });
    const r = t.upsert.mock.calls[0]![0];
    expect(r.login).toEqual({ mode: 'none' });
    expect(r.vatMode).toBe('nieznane');
    expect(sanitizeRecipes([r], isSelector)).toEqual([r]);
  });

  it('discards with no id when no address was accepted', async () => {
    const t = setup(marcellOptions());
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'closed' });
    expect(t.onDiscard).toHaveBeenCalledWith(null, false);
  });

  it('asks to click again after a miss, and fails only when the correction rounds run out', async () => {
    const t = setup(marcellOptions({ onPick: () => {} }));
    const c = createTeachController(t.deps, { kind: 'new' });
    await toFirstConfirm(t, c.send);
    await c.send({ type: 'no' });
    await c.send({ type: 'fix', target: 'title' });
    // No other name to offer, and every click hits nothing: round 1 was the "no", rounds 2 and 3 the misses,
    // the third miss is the fourth round.
    expect(t.page.picks).toBe(3);
    expect(t.states.some((s) => s.step === 'pick' && s.message === MSG_PICK_AGAIN)).toBe(true);
    expect(t.last().step).toBe('failed');
    expect(t.page.marks[t.page.marks.length - 1]).toBeNull();
    await c.send({ type: 'save-diagnostics' });
    expect(t.deps.saveDiagnostics).toHaveBeenCalledTimes(1);
  });

  it('reads the name after a missed click and a good one', async () => {
    const t = setup(
      marcellOptions({
        onPick: (doc, n) => {
          if (n === 2) doc.querySelector('article.product-miniature .product-title a')!.setAttribute('data-wc-pick', '1');
        },
      }),
    );
    const c = createTeachController(t.deps, { kind: 'new' });
    await toFirstConfirm(t, c.send);
    const title = t.last().reading!.title;
    await c.send({ type: 'no' });
    await c.send({ type: 'fix', target: 'title' });
    expect(t.page.picks).toBe(2);
    expect(t.last()).toMatchObject({ step: 'confirm', busy: false, rounds: 2, reading: { title } });
    expect(t.last().message).toBeUndefined();
  });

  it('asks to point at the price when the pointed product list reads too few prices', async () => {
    const t = setup(
      marcellOptions({
        onPick: (doc, n) => {
          const cards = [...doc.querySelectorAll('article.product-miniature')];
          if (n <= 2) cards[n - 1]!.querySelector('.product-title a')!.setAttribute('data-wc-pick', '1');
          // The store now asks for most prices.
          if (n === 2) {
            for (const card of cards.slice(2)) {
              card.querySelectorAll('.price, .pricenetto').forEach((p) => (p.textContent = 'Zapytaj o cenę'));
            }
          }
        },
      }),
    );
    const c = createTeachController(t.deps, { kind: 'new' });
    await toFirstConfirm(t, c.send);
    await c.send({ type: 'no' });
    await c.send({ type: 'fix', target: 'cards' });
    const afterCards = t.states.findIndex((s) => s.step === 'pick' && s.pickTarget === 'price');
    expect(afterCards).toBeGreaterThan(-1);
    // The clicks were right: the switch says so and costs no round (the one round was the "no").
    expect(t.states[afterCards]!.message).toBe(MSG_PICK_PRICE);
    expect(t.states[afterCards]!.rounds).toBe(1);
    expect(t.page.picks).toBeGreaterThanOrEqual(3);
  });

  it('fails instead of offering to save when the checks could not run', async () => {
    const t = setup(marcellOptions(), {
      parse: (html, url) => {
        if (html === 'BOOM') throw new Error('broken page');
        return parse(html, url);
      },
    });
    t.guestSearch.mockImplementation(async () => ({ html: 'BOOM', url: MC_HOME }));
    const c = createTeachController(t.deps, { kind: 'new' });
    await toFirstConfirm(t, c.send);
    await c.send({ type: 'yes' });
    await c.send({ type: 'vat', mode: 'brutto' });
    await c.send({ type: 'phrase2', text: 'bateria' });
    await c.send({ type: 'yes' });
    expect(t.last()).toMatchObject({ step: 'failed', busy: false });
    expect(t.states.some((s) => s.step === 'summary')).toBe(false);
    await c.send({ type: 'save' });
    expect(t.upsert).not.toHaveBeenCalled();
  });

  it('gives up a verification by elapsed time, counting the time spent searching', async () => {
    const t = setup(
      marcellOptions({
        route: (start) => ({ shown: { html: '<html><body></body></html>', url: startUrl(start) }, outcome: 'challenge' }),
      }),
    );
    let clock = 0;
    t.deps.now = () => new Date((clock += 400));
    t.deps.timing = { challengePollMs: 1, challengeTimeoutMs: 2000, wait: async () => {} };
    const c = createTeachController(t.deps, { kind: 'new' });
    await toFirstConfirm(t, c.send);
    await c.send({ type: 'yes' });
    await c.send({ type: 'vat', mode: 'brutto' });
    await c.send({ type: 'phrase2', text: 'bateria' });
    expect(t.last()).toMatchObject({ step: 'phrase2', busy: false, challenge: false });
    expect(t.page.log.filter((l) => l === 'search').length).toBeLessThan(10);
  });

  it('stops a watch that started after the wizard was cancelled', async () => {
    const t = setup(marcellOptions());
    let release!: () => void;
    t.page.watchGate = new Promise<void>((r) => (release = r));
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'mar-cell.pl' });
    const loggedIn = c.send({ type: 'logged-in' });
    await vi.waitFor(() => expect(t.page.log).toContain('watch'));
    await c.send({ type: 'cancel' });
    release();
    await loggedIn;
    expect(t.page.watching).toBe(false);
    expect(t.page.log[t.page.log.length - 1]).toBe('stop');
    expect(t.onDiscard).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------------------------------------
// A plain shop with three prices on each card

const SHOP_HOME = 'https://sklep-test.pl/';
const SHOP_RESULTS: Shown = {
  url: 'https://sklep-test.pl/szukaj?q=bateria',
  html: `<!doctype html><html><head><title>Sklep</title></head><body><main><div class="list">${[1, 2, 3, 4, 5]
    .map(
      (i) => `<article class="product"><h2 class="name"><a href="/p/${i}">Bateria iPhone ${10 + i}</a></h2>
        <span class="gross">${120 + i},00 zł brutto</span><span class="net">${100 + i},00 zł netto</span>
        <del class="old">${150 + i},00 zł</del><span class="stock">Dostępny</span></article>`,
    )
    .join('')}</div></main></body></html>`,
};

describe('createTeachController — proposals', { timeout: SLOW }, () => {
  it('applies a proposed price to the reading as it is now, keeping earlier corrections', async () => {
    const t = setup({
      title: 'Sklep',
      observation: { query: 'bateria', pageUrl: SHOP_HOME, inputSelector: 'input[name="q"]' },
      route: (start) => ({ shown: { html: SHOP_RESULTS.html, url: startUrl(start) }, outcome: 'results' }),
    });
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'sklep-test.pl' });
    await c.send({ type: 'no-login' });
    t.page.shown = { ...SHOP_RESULTS };
    await c.send({ type: 'results-visible' });
    expect(t.last().reading).toMatchObject({ priceText: '121,00 zł brutto', hasAvailability: true });
    await c.send({ type: 'no' });
    await c.send({ type: 'fix', target: 'price' });
    expect(t.last().reading?.priceText).toBe('101,00 zł netto');
    // Availability is said not to be on the list, then the next price is asked for.
    await c.send({ type: 'no' });
    await c.send({ type: 'no-availability' });
    await c.send({ type: 'no' });
    await c.send({ type: 'fix', target: 'price' });
    expect(t.last().reading).toMatchObject({ priceText: '151,00 zł', hasAvailability: false });
    expect(t.page.marks[t.page.marks.length - 1]!.fields).toHaveLength(2);
  });
});

const shopOptions = (over: Partial<FakeOptions> = {}): FakeOptions => ({
  title: 'Sklep',
  observation: { query: 'bateria', pageUrl: SHOP_HOME, inputSelector: 'input[name="q"]' },
  route: (start) => ({ shown: { html: SHOP_RESULTS.html, url: startUrl(start) }, outcome: 'results' }),
  ...over,
});

/** Address → no login → the user's search shows the shop's results → the guess. */
async function toShopConfirm(t: ReturnType<typeof setup>, send: ReturnType<typeof createTeachController>['send'], shown: Shown = SHOP_RESULTS) {
  await send({ type: 'address', text: 'sklep-test.pl' });
  await send({ type: 'no-login' });
  t.page.shown = { ...shown };
  await send({ type: 'results-visible' });
}

/** From the first confirm to the summary. */
async function toSummary(send: ReturnType<typeof createTeachController>['send']) {
  await send({ type: 'yes' });
  await send({ type: 'vat', mode: 'brutto' });
  await send({ type: 'phrase2', text: 'bateria' });
  await send({ type: 'yes' });
}

/** The first card's availability, then the first card's name: what the user clicks in pick 1 and pick 2. */
const stockThenName = (doc: Document, n: number): void => {
  const first = doc.querySelector('article.product')!;
  (n === 1 ? first.querySelector('.stock') : first.querySelector('.name a'))!.setAttribute('data-wc-pick', '1');
};

describe('createTeachController — a pick the wizard has moved on from', { timeout: SLOW }, () => {
  /** At "Wskaż dostępność" with the pick held on the page. */
  async function atAvailabilityPick() {
    const t = setup(shopOptions({ onPick: stockThenName }));
    t.page.holdPicks = true;
    const c = createTeachController(t.deps, { kind: 'new' });
    await toShopConfirm(t, c.send);
    expect(t.last().reading?.hasAvailability).toBe(true);
    await c.send({ type: 'no' });
    const picking = c.send({ type: 'fix', target: 'availability' });
    await vi.waitFor(() => expect(t.page.held).toHaveLength(1));
    expect(t.last()).toMatchObject({ step: 'pick', pickTarget: 'availability' });
    return { t, c, picking };
  }

  it('stops the pick on the page when the user says availability is not on the list', async () => {
    const { t, c, picking } = await atAvailabilityPick();
    await c.send({ type: 'no-availability' });
    expect(t.page.log).toContain('stop-pick');
    expect(t.last()).toMatchObject({ step: 'confirm', busy: false, reading: { hasAvailability: false } });
    t.page.held[0]!('superseded');
    await picking;
    expect(t.last()).toMatchObject({ step: 'confirm', busy: false, reading: { hasAvailability: false } });
  });

  it('ignores a late click on the old pick: availability stays out', async () => {
    const { t, c, picking } = await atAvailabilityPick();
    await c.send({ type: 'no-availability' });
    const count = t.states.length;
    const marks = t.page.marks.length;
    // The click arrives after all (the page did not stop in time).
    t.page.held[0]!(true);
    await picking;
    expect(t.states).toHaveLength(count);
    expect(t.page.marks).toHaveLength(marks);
    expect(t.page.marks.at(-1)!.fields).toHaveLength(2);
    t.page.holdPicks = false;
    await toSummary(c.send);
    expect(t.last().step).toBe('summary');
    expect(t.last().notes).toContain(NOTE_NO_AVAILABILITY);
    await c.send({ type: 'save' });
    expect(t.upsert.mock.calls[0]![0].fields.availability).toBeUndefined();
  });

  it.each<PickResult>([false, 'superseded', true])('an old pick answering %s after a new pick started costs nothing', async (late) => {
    const { t, c, picking } = await atAvailabilityPick();
    await c.send({ type: 'no-availability' });
    await c.send({ type: 'no' });
    const rounds = t.last().rounds;
    const naming = c.send({ type: 'fix', target: 'title' });
    await vi.waitFor(() => expect(t.page.held).toHaveLength(2));
    expect(t.last()).toMatchObject({ step: 'pick', pickTarget: 'title' });
    t.page.held[0]!(late);
    await picking;
    expect(t.page.picks).toBe(2);
    expect(t.states.some((s) => s.message === MSG_PICK_AGAIN)).toBe(false);
    expect(t.last()).toMatchObject({ step: 'pick', pickTarget: 'title', rounds });
    // The new pick still works.
    t.page.held[1]!(true);
    await naming;
    expect(t.last()).toMatchObject({ step: 'confirm', busy: false, rounds, reading: { hasAvailability: false } });
    expect(t.last().reading?.title).toBe('Bateria iPhone 11');
  });

  it('starts the pick again, without a round, when the page drops it on its own', async () => {
    const t = setup(shopOptions({ onPick: (doc) => doc.querySelector('article.product .name a')!.setAttribute('data-wc-pick', '1') }));
    t.page.holdPicks = true;
    const c = createTeachController(t.deps, { kind: 'new' });
    await toShopConfirm(t, c.send);
    await c.send({ type: 'no' });
    const rounds = t.last().rounds;
    const naming = c.send({ type: 'fix', target: 'title' });
    await vi.waitFor(() => expect(t.page.held).toHaveLength(1));
    t.page.held[0]!('superseded'); // the page was replaced under the pick
    await vi.waitFor(() => expect(t.page.held).toHaveLength(2));
    expect(t.last()).toMatchObject({ step: 'pick', pickTarget: 'title', rounds });
    expect(t.states.some((s) => s.message === MSG_PICK_AGAIN)).toBe(false);
    t.page.held[1]!(true);
    await naming;
    expect(t.last()).toMatchObject({ step: 'confirm', rounds });
  });

  it('stops the pick when the wizard is cancelled while pointing', async () => {
    const { t, c, picking } = await atAvailabilityPick();
    await c.send({ type: 'cancel' });
    expect(t.page.log).toContain('stop-pick');
    t.page.held[0]!(true);
    await picking;
    expect(t.last().step).toBe('done');
    expect(t.upsert).not.toHaveBeenCalled();
  });
});

/** A shop that writes nothing on products it has and puts a badge on those it does not (2 and 4). */
const badgeShop = (stock: string): Shown => ({
  url: SHOP_RESULTS.url,
  html: `<!doctype html><html><head><title>Sklep</title></head><body><main><div class="list">${[1, 2, 3, 4, 5]
    .map(
      (i) => `<article class="product"><h2 class="name"><a href="/p/${i}">Bateria iPhone ${10 + i}</a></h2>
        ${i % 2 === 0 ? '<span class="off">Chwilowo niedostępny</span>' : ''}<span class="gross">${120 + i},00 zł brutto</span>${stock}</article>`,
    )
    .join('')}</div></main></body></html>`,
});

describe('createTeachController — a badge only unavailable products carry', { timeout: SLOW }, () => {
  it('reads it on its own, says how many products it marks, and saves it', async () => {
    const shop = badgeShop('');
    const t = setup(shopOptions({ route: (start) => ({ shown: { html: shop.html, url: startUrl(start) }, outcome: 'results' }) }));
    const c = createTeachController(t.deps, { kind: 'new' });
    await toShopConfirm(t, c.send, shop);
    expect(t.last().reading).toMatchObject({ count: 5, stock: true, hasAvailability: true, markedOut: 2 });
    await toSummary(c.send);
    await c.send({ type: 'save' });
    expect(t.upsert.mock.calls[0]![0].fields.availability).toEqual({ selector: '.off', whenAbsent: 'in-stock' });
  });

  it('takes the badge when the user clicks it on a product that is not the first', async () => {
    // The guess reads the delivery note as availability; the user corrects it by clicking a badge.
    const shop = badgeShop('<span class="ship">Dostępny w 24h</span>');
    const t = setup(
      shopOptions({
        route: (start) => ({ shown: { html: shop.html, url: startUrl(start) }, outcome: 'results' }),
        onPick: (doc) => doc.querySelectorAll('article.product')[1]!.querySelector('.off')!.setAttribute('data-wc-pick', '1'),
      }),
    );
    const c = createTeachController(t.deps, { kind: 'new' });
    await toShopConfirm(t, c.send, shop);
    expect(t.last().reading?.markedOut).toBeUndefined();
    await c.send({ type: 'no' });
    await c.send({ type: 'fix', target: 'availability' });
    expect(t.last()).toMatchObject({ step: 'confirm', reading: { stock: true, markedOut: 2 } });
  });
});

describe('createTeachController — what a saved store may hold', { timeout: SLOW }, () => {
  const tracking = `utm_source=${'x'.repeat(300)}&returnUrl=${'%2F'.repeat(80)}`;

  it('saves a short search address when the store adds long tracking to it', async () => {
    const t = setup(shopOptions({ observation: { query: 'bateria', pageUrl: `${SHOP_HOME}?${tracking}`, inputSelector: 'input[name="q"]' } }));
    const c = createTeachController(t.deps, { kind: 'new' });
    await toShopConfirm(t, c.send, { html: SHOP_RESULTS.html, url: `https://sklep-test.pl/szukaj?${tracking}&q=bateria` });
    await toSummary(c.send);
    expect(t.last().step).toBe('summary');
    await c.send({ type: 'save' });
    expect(t.upsert).toHaveBeenCalledTimes(1);
    expect(t.upsert.mock.calls[0]![0].search).toEqual({ kind: 'url', template: 'https://sklep-test.pl/szukaj?q={query}' });
  });

  it('fails before the summary when the store cannot be saved in a form that loads again', async () => {
    const longField = `input${':not(.a)'.repeat(70)}`;
    expect(isSelector(longField)).toBe(true);
    const t = setup(shopOptions({ observation: { query: 'bateria', pageUrl: SHOP_HOME, inputSelector: longField } }));
    const c = createTeachController(t.deps, { kind: 'new' });
    await toShopConfirm(t, c.send, { html: SHOP_RESULTS.html, url: 'https://sklep-test.pl/wyniki?id=1' });
    await toSummary(c.send);
    expect(t.last()).toMatchObject({ step: 'failed', busy: false });
    expect(t.states.some((s) => s.step === 'summary')).toBe(false);
    await c.send({ type: 'save' });
    expect(t.upsert).not.toHaveBeenCalled();
  });

  it.each([
    ['only by typing into a field', 'https://inny-sklep.pl/wyniki?id=1'],
    ['by address', 'https://inny-sklep.pl/szukaj?q=bateria'],
  ])('fails before the summary when another site did the searching, %s', async (_name, url) => {
    // Its products link to this store, so the reading itself is fine.
    const html = SHOP_RESULTS.html.replaceAll('href="/', `href="${SHOP_HOME}`);
    const t = setup(
      shopOptions({
        observation: { query: 'bateria', pageUrl: 'https://inny-sklep.pl/', inputSelector: 'input[name="q"]' },
        route: (start) => ({ shown: { html, url: startUrl(start) }, outcome: 'results' }),
      }),
    );
    const c = createTeachController(t.deps, { kind: 'new' });
    await toShopConfirm(t, c.send, { html, url });
    await toSummary(c.send);
    expect(t.last()).toMatchObject({ step: 'failed', busy: false });
    expect(t.states.some((s) => s.step === 'summary')).toBe(false);
    await c.send({ type: 'save' });
    expect(t.upsert).not.toHaveBeenCalled();
  });

  it('cleans up instead of claiming a save the registry refused', async () => {
    const t = setup(shopOptions());
    t.upsert.mockImplementation(() => false);
    const c = createTeachController(t.deps, { kind: 'new' });
    await toShopConfirm(t, c.send);
    await toSummary(c.send);
    await c.send({ type: 'save' });
    expect(t.upsert).toHaveBeenCalledTimes(1);
    expect(t.onDiscard).toHaveBeenCalledWith('u-sklep-test-pl', false);
  });
});

describe('createTeachController — a store that moves to another address', { timeout: SLOW }, () => {
  const NEW_HOME = 'https://www.sklep-test.com.pl/';
  const moved = (url: string): string => (url.includes('sklep-test.pl') ? `${NEW_HOME}start` : url);

  it('learns the store at the address it ends up on', async () => {
    const t = setup(
      shopOptions({
        redirect: moved,
        observation: { query: 'bateria', pageUrl: NEW_HOME, inputSelector: 'input[name="q"]' },
      }),
    );
    const c = createTeachController(t.deps, { kind: 'new' });
    await toShopConfirm(t, c.send, { html: SHOP_RESULTS.html, url: `${NEW_HOME}szukaj?q=bateria` });
    // Opened again at the new address, so the store gets that address's own login.
    expect(t.page.log.filter((l) => l.startsWith('load'))).toEqual(['load https://sklep-test.pl/', `load ${NEW_HOME}`]);
    expect(t.last().name).toBe('Sklep');
    expect(t.last().step).toBe('confirm');
    await toSummary(c.send);
    await c.send({ type: 'save' });
    const r = t.upsert.mock.calls[0]![0];
    expect(r.id).toBe('u-sklep-test-com-pl');
    expect(r.homeUrl).toBe(NEW_HOME);
    expect(r.search).toEqual({ kind: 'url', template: `${NEW_HOME}szukaj?q={query}` });
  });

  it('names the store after the new address when the page has no title', async () => {
    const t = setup(shopOptions({ redirect: moved, title: '' }));
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'sklep-test.pl' });
    expect(t.last()).toMatchObject({ step: 'login', name: 'sklep-test.com.pl' });
  });

  it('refuses when the new address is a store already on the list', async () => {
    const t = setup(shopOptions({ redirect: moved }), {
      registry: { hasHost: (url) => url.includes('sklep-test.com.pl'), upsert: vi.fn(() => true) },
    });
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'sklep-test.pl' });
    expect(t.last()).toMatchObject({ step: 'address', busy: false, message: MSG_ALREADY_KNOWN });
  });

  it('refuses a store that moves to a page without https', async () => {
    const t = setup(shopOptions({ redirect: (url) => url.replace('https://', 'http://') }));
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'sklep-test.pl' });
    expect(t.last()).toMatchObject({ step: 'address', busy: false, message: MSG_LOAD_FAILED });
  });

  const loads = (t: ReturnType<typeof setup>): string[] => t.page.log.filter((l) => l.startsWith('load'));
  const chain = (hosts: Record<string, string>) => (url: string): string | undefined => {
    const next = hosts[new URL(url).host];
    return next && `https://${next}/`;
  };

  it('follows a store that wants to go to another site, and says where the user logs in', async () => {
    const t = setup(shopOptions({ movedTo: chain({ 'sklep.pl': 'sklep.com.pl' }), title: '' }));
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'sklep.pl' });
    expect(loads(t)).toEqual(['load https://sklep.pl/', 'load https://sklep.com.pl/']);
    expect(t.last()).toMatchObject({ step: 'login', busy: false, host: 'sklep.com.pl', name: 'sklep.com.pl' });
    await c.send({ type: 'cancel' });
    expect(t.onDiscard).toHaveBeenCalledWith('u-sklep-com-pl', false);
  });

  it('takes a page that opened and then wanted to go elsewhere as moved too', async () => {
    const t = setup(shopOptions());
    const load = t.page.load.bind(t.page);
    t.page.load = async (url) => ({ ...(await load(url)), ...(url === 'https://sklep.pl/' ? { movedTo: 'https://sklep.com.pl/' } : {}) });
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'sklep.pl' });
    expect(t.last()).toMatchObject({ step: 'login', host: 'sklep.com.pl' });
  });

  it('follows three moves and no more', async () => {
    const hosts = { 'a.pl': 'b.pl', 'b.pl': 'c.pl', 'c.pl': 'd.pl' };
    const three = setup(shopOptions({ movedTo: chain(hosts) }));
    await createTeachController(three.deps, { kind: 'new' }).send({ type: 'address', text: 'a.pl' });
    expect(three.last()).toMatchObject({ step: 'login', host: 'd.pl' });

    const four = setup(shopOptions({ movedTo: chain({ ...hosts, 'd.pl': 'e.pl' }) }));
    await createTeachController(four.deps, { kind: 'new' }).send({ type: 'address', text: 'a.pl' });
    expect(loads(four)).toHaveLength(4);
    expect(four.last()).toMatchObject({ step: 'address', busy: false, message: MSG_LOAD_FAILED });
    expect(four.last().host).toBeUndefined();
  });

  it('gives up on two addresses that point at each other', async () => {
    const t = setup(shopOptions({ movedTo: chain({ 'a.pl': 'b.pl', 'b.pl': 'a.pl' }) }));
    await createTeachController(t.deps, { kind: 'new' }).send({ type: 'address', text: 'a.pl' });
    expect(loads(t)).toHaveLength(4);
    expect(t.last()).toMatchObject({ step: 'address', busy: false, message: MSG_LOAD_FAILED });
  });

  it('refuses a known store after a move without opening it', async () => {
    const t = setup(shopOptions({ movedTo: chain({ 'sklep.pl': 'sklep.com.pl' }) }), {
      registry: { hasHost: (url) => url.includes('sklep.com.pl'), upsert: vi.fn(() => true) },
    });
    await createTeachController(t.deps, { kind: 'new' }).send({ type: 'address', text: 'sklep.pl' });
    expect(loads(t)).toEqual(['load https://sklep.pl/']);
    expect(t.last()).toMatchObject({ step: 'address', busy: false, message: MSG_ALREADY_KNOWN });
  });

  it('does not try an address again that sends to itself', async () => {
    const t = setup(shopOptions({ movedTo: (url) => url }));
    await createTeachController(t.deps, { kind: 'new' }).send({ type: 'address', text: 'sklep.pl' });
    expect(loads(t)).toHaveLength(1);
    expect(t.last()).toMatchObject({ step: 'address', busy: false, message: MSG_LOAD_FAILED });
  });

  it('does not follow a store to an address nobody could type in', async () => {
    const t = setup(shopOptions({ movedTo: () => 'https://192.168.0.1/' }));
    await createTeachController(t.deps, { kind: 'new' }).send({ type: 'address', text: 'sklep.pl' });
    expect(loads(t)).toHaveLength(1);
    expect(t.last()).toMatchObject({ step: 'address', busy: false, message: MSG_LOAD_FAILED });
  });

  it('opens nothing more once the wizard was cancelled during a move', async () => {
    const t = setup(shopOptions({ movedTo: chain({ 'sklep.pl': 'sklep.com.pl' }) }));
    const c = createTeachController(t.deps, { kind: 'new' });
    const load = t.page.load.bind(t.page);
    t.page.load = async (url) => {
      const answer = await load(url);
      await c.send({ type: 'closed' });
      return answer;
    };
    await c.send({ type: 'address', text: 'sklep.pl' });
    expect(loads(t)).toEqual(['load https://sklep.pl/']);
    expect(t.last().step).toBe('done');
  });

  it('keeps the address when the store only adds or drops www', async () => {
    const t = setup(shopOptions({ redirect: (url) => url.replace('https://sklep-test.pl', 'https://www.sklep-test.pl') }));
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'sklep-test.pl' });
    expect(t.page.log.filter((l) => l.startsWith('load'))).toHaveLength(1);
    expect(t.last()).toMatchObject({ step: 'login', host: 'www.sklep-test.pl' });
  });
});

// ---------------------------------------------------------------------------------------------------------
// CCS

const CCS_HOME = 'https://ccsonline.biz.pl/';
const CCS_RESULTS: Shown = { html: file('ccsonline/logged-in-results.html'), url: 'https://ccsonline.biz.pl/szukaj?controller=search&s=lcd' };
const CCS_EMPTY = '<html><body><main><section id="content"><p class="no-products">Brak produktów</p></section></main></body></html>';

const ccsOptions = (): FakeOptions => ({
  title: 'CCS Online',
  observation: { query: 'lcd', pageUrl: CCS_HOME, inputSelector: 'input[name="s"]' },
  route: (start) => {
    const url = startUrl(start);
    return url.includes(NONSENSE_QUERY)
      ? { shown: { html: CCS_EMPTY, url }, outcome: 'nothing' }
      : { shown: { html: CCS_RESULTS.html, url }, outcome: 'results' };
  },
});

describe('createTeachController — CCS', { timeout: SLOW }, () => {
  it('marks availability too, and stops marking it once the user says it is not on the list', async () => {
    const t = setup(ccsOptions());
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'ccsonline.biz.pl' });
    await c.send({ type: 'no-login' });
    t.page.shown = { ...CCS_RESULTS };
    await c.send({ type: 'results-visible' });
    expect(t.last().reading?.hasAvailability).toBe(true);
    expect(t.page.marks[0]!.fields).toHaveLength(3);
    await c.send({ type: 'no' });
    await c.send({ type: 'no-availability' });
    expect(t.last()).toMatchObject({ step: 'confirm', reading: { hasAvailability: false, stock: null } });
    expect(t.page.marks).toHaveLength(2);
    expect(t.page.marks[1]!.fields).toEqual(t.page.marks[0]!.fields.slice(0, 2));
  });

  it('detects the login marker and that guests see no prices', async () => {
    const t = setup(ccsOptions());
    t.guestSearch.mockImplementation(async (start) => ({ html: file('ccsonline/guest-results.html'), url: startUrl(start) }));
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'ccsonline.biz.pl' });
    await c.send({ type: 'logged-in' });
    t.page.shown = { ...CCS_RESULTS };
    await c.send({ type: 'results-visible' });
    expect(t.last().step).toBe('confirm');
    await c.send({ type: 'yes' });
    await c.send({ type: 'vat', mode: 'brutto' });
    await c.send({ type: 'phrase2', text: 'lcd' });
    await c.send({ type: 'yes' });
    expect(t.last().step).toBe('summary');
    expect(t.last().notes).not.toContain(NOTE_NO_LOGIN_MARKER);
    expect(t.last().notes).not.toContain(NOTE_NO_EMPTY_MARKER);
    await c.send({ type: 'save' });
    const r = t.upsert.mock.calls[0]![0];
    expect(r.login).toMatchObject({ mode: 'detected', requiresLogin: true });
    expect(r.empty).toHaveProperty('selector');
    expect(sanitizeRecipes([r], isSelector)).toEqual([r]);
  });
});

// ---------------------------------------------------------------------------------------------------------
// Teaching again

describe('createTeachController — reteach', { timeout: SLOW }, () => {
  let once: Promise<StoreRecipe> | undefined;
  const taught = (): Promise<StoreRecipe> => (once ??= teach());
  async function teach(): Promise<StoreRecipe> {
    const t = setup(marcellOptions());
    const c = createTeachController(t.deps, { kind: 'new' });
    await toFirstConfirm(t, c.send);
    await c.send({ type: 'yes' });
    await c.send({ type: 'vat', mode: 'brutto' });
    await c.send({ type: 'phrase2', text: 'bateria' });
    await c.send({ type: 'yes' });
    await c.send({ type: 'save' });
    return { ...t.upsert.mock.calls[0]![0], name: 'Mój Mar-Cell', loginUrl: 'https://mar-cell.pl/moje-konto' };
  }

  it('keeps the id, address and name, starting from the login step', async () => {
    const old = await taught();
    const t = setup(marcellOptions({ title: 'Inny tytuł' }));
    const c = createTeachController(t.deps, { kind: 'reteach', recipe: old });
    expect(t.last()).toMatchObject({ step: 'login', reteach: true, name: 'Mój Mar-Cell', host: 'mar-cell.pl' });
    await c.send({ type: 'logged-in' });
    t.page.shown = { ...MC_RESULTS };
    await c.send({ type: 'results-visible' });
    await c.send({ type: 'yes' });
    await c.send({ type: 'vat', mode: 'netto' });
    await c.send({ type: 'phrase2', text: 'bateria' });
    await c.send({ type: 'yes' });
    await c.send({ type: 'save' });
    const r = t.upsert.mock.calls[0]![0];
    expect(r.id).toBe(old.id);
    expect(r.homeUrl).toBe(old.homeUrl);
    expect(r.loginUrl).toBe(old.loginUrl);
    expect(r.name).toBe('Mój Mar-Cell');
    expect(r.vatMode).toBe('netto');
    expect(sanitizeRecipes([r], isSelector)).toEqual([r]);
  });

  it('takes the page the user ended up on during login as the login page', async () => {
    const old = await taught();
    const t = setup(marcellOptions());
    const c = createTeachController(t.deps, { kind: 'reteach', recipe: old });
    // Any event waits for the start (old login page loaded); then the user moves on while logging in.
    await c.send({ type: 'name', text: old.name });
    t.page.shown = { html: '<html><body></body></html>', url: 'https://mar-cell.pl/logowanie?back=my-account' };
    await c.send({ type: 'no-login' });
    t.page.shown = { ...MC_RESULTS };
    await c.send({ type: 'results-visible' });
    await c.send({ type: 'yes' });
    await c.send({ type: 'vat', mode: 'brutto' });
    await c.send({ type: 'phrase2', text: 'bateria' });
    await c.send({ type: 'yes' });
    await c.send({ type: 'save' });
    const r = t.upsert.mock.calls[0]![0];
    expect(r.loginUrl).toBe('https://mar-cell.pl/logowanie?back=my-account');
    expect(r.id).toBe(old.id);
  });

  it('waits for the start of a reteach, even when the page fails to load', async () => {
    const old = await taught();
    const t = setup(marcellOptions());
    t.page.failLoad = true;
    const c = createTeachController(t.deps, { kind: 'reteach', recipe: old });
    await c.send({ type: 'no-login' });
    expect(t.page.log[0]).toBe(`load ${old.loginUrl}`);
    expect(t.last()).toMatchObject({ step: 'search', name: old.name });
  });

  it('discards as a reteach', async () => {
    const old = await taught();
    const t = setup(marcellOptions());
    const c = createTeachController(t.deps, { kind: 'reteach', recipe: old });
    await c.send({ type: 'cancel' });
    expect(t.onDiscard).toHaveBeenCalledWith(old.id, true);
    expect(t.upsert).not.toHaveBeenCalled();
  });
});
