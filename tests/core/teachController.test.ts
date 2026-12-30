import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { marcell } from '../../src/adapters/marcell';
import type { SearchStart } from '../../src/core/adapter';
import { adapterFromRecipe } from '../../src/core/recipeAdapter';
import { sanitizeRecipes } from '../../src/core/recipeStore';
import { SearchFieldMissing } from '../../src/core/runner';
import { cleanPageUrl } from '../../src/core/storeUrl';
import { NONSENSE_QUERY } from '../../src/core/teachChecks';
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
  MSG_LOGIN_AGAIN,
  MSG_NO_RESULTS_SEARCH,
  MSG_PICK_AGAIN,
  MSG_PICK_PRICE,
  MSG_POPULAR_PHRASE,
  MSG_SAVE_FAILED,
  takenMessage,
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
  /** What the user points at in the first search. */
  field: Pointed;
  button?: Pointed;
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
type Pointed = Awaited<ReturnType<TeachPage['pointed']>>;

/** A store page that serves saved files. */
class FakePage implements TeachPage {
  log: string[] = [];
  private now: Shown = { html: '<html><body></body></html>', url: 'about:blank' };
  private login: string | null = null;
  marks: Mark[] = [];
  starts: SearchStart[] = [];
  searchOpts: Array<{ settleMs: number } | undefined> = [];
  /** Searches sent with `begin`; the test then sets what the page shows. */
  begun: SearchStart[] = [];
  onBegin: (start: SearchStart) => void = () => {};
  /** Whether the wizard is pointing at the search now; those picks are not counted in `picks`. */
  pointingAtSearch: () => boolean = () => false;
  /** What the next picks of the search answer; a click once there is nothing here. */
  searchPicks: Array<PickResult | Promise<PickResult>> = [];
  picks = 0;
  failLoad = false;
  failSnapshot = false;
  /** When set, every pick waits until the test settles it through `held` (a click, an Esc, a later pick...). */
  holdPicks = false;
  held: Array<(r: PickResult) => void> = [];

  constructor(private o: FakeOptions) {}

  get shown(): Shown {
    return this.now;
  }
  /** Every page shown is looked at for a password field, as the real page does when one opens. */
  set shown(s: Shown) {
    this.now = s;
    if (/type="password"/.test(s.html)) this.login = s.url;
  }
  loginPage(): string | null {
    return this.login;
  }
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
    this.log.push('snapshot');
    return { ...this.shown };
  }
  async look() {
    if (this.failSnapshot) throw new Error('gone');
    this.log.push('look');
    return { url: this.shown.url, passwordFields: parse(this.shown.html, this.shown.url).querySelectorAll('input[type="password"]').length };
  }
  async pointed(part: 'field' | 'button') {
    this.log.push(`pointed ${part}`);
    return (part === 'field' ? this.o.field : this.o.button) ?? null;
  }
  async begin(start: SearchStart) {
    this.log.push('begin');
    this.begun.push(start);
    this.onBegin(start);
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
  /** What the last pick was given to say whose page is shown. */
  onAway: Parameters<TeachPage['pick']>[0];
  async pick(onAway?: Parameters<TeachPage['pick']>[0]): Promise<PickResult> {
    this.onAway = onAway;
    if (this.pointingAtSearch()) return this.searchPicks.shift() ?? true;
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
    registry: { hasHost: () => false, takenBy: () => undefined, upsert },
    preferVat: 'brutto',
    now: () => new Date('2026-12-09T10:00:00Z'),
    onState: (s) => states.push(s),
    onDiscard,
    saveDiagnostics: vi.fn(),
    timing: { challengePollMs: 1, challengeTimeoutMs: 1000, wait: async () => {} },
    ...extra,
  };
  const last = (): TeachState => states[states.length - 1]!;
  page.pointingAtSearch = () => states.at(-1)?.step === 'point-search';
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
  field: { pageUrl: MC_HOME, selector: 'input[name="s"]' },
  route: (start) => {
    const url = startUrl(start);
    return url.includes(NONSENSE_QUERY)
      ? { shown: { html: MC_EMPTY, url }, outcome: 'nothing' }
      : { shown: { html: MC_RESULTS.html, url }, outcome: 'results' };
  },
  ...over,
});

/** Address → logged in → the first search shows Mar-Cell results → the guess. */
async function toFirstConfirm(t: ReturnType<typeof setup>, send: (e: Parameters<ReturnType<typeof createTeachController>['send']>[0]) => Promise<void>) {
  await send({ type: 'address', text: 'mar-cell.pl' });
  await send({ type: 'logged-in' });
  await send({ type: 'phrase1', text: 'lcd iphone 13' });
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
    const t = setup(marcellOptions(), { registry: { hasHost: () => true, takenBy: () => undefined, upsert: vi.fn() } });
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

  it('turns a failed snapshot into "no results"', async () => {
    const t = setup(marcellOptions());
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'mar-cell.pl' });
    await c.send({ type: 'logged-in' });
    await c.send({ type: 'phrase1', text: 'lcd iphone 13' });
    t.page.failSnapshot = true;
    await c.send({ type: 'results-visible' });
    expect(t.last()).toMatchObject({ step: 'search', busy: false, message: MSG_NO_RESULTS_SEARCH });
  });

  it('asks for a more popular part when the list is short', async () => {
    const t = setup(marcellOptions());
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'mar-cell.pl' });
    await c.send({ type: 'logged-in' });
    await c.send({ type: 'phrase1', text: 'lcd iphone 13' });
    const doc = parse(MC_RESULTS.html, MC_RESULTS.url);
    [...doc.querySelectorAll('article.product-miniature')].slice(2).forEach((a) => a.remove());
    t.page.shown = { html: doc.documentElement.outerHTML, url: MC_RESULTS.url };
    await c.send({ type: 'results-visible' });
    expect(t.last()).toMatchObject({ step: 'search', busy: false, message: MSG_POPULAR_PHRASE });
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
    await c.send({ type: 'phrase1', text: 'lcd iphone 13' });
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
      field: { pageUrl: SHOP_HOME, selector: 'input[name="q"]' },
      route: (start) => ({ shown: { html: SHOP_RESULTS.html, url: startUrl(start) }, outcome: 'results' }),
    });
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'sklep-test.pl' });
    await c.send({ type: 'no-login' });
    await c.send({ type: 'phrase1', text: 'bateria' });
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
  field: { pageUrl: SHOP_HOME, selector: 'input[name="q"]' },
  route: (start) => ({ shown: { html: SHOP_RESULTS.html, url: startUrl(start) }, outcome: 'results' }),
  ...over,
});

/** Address → no login → the first search shows the shop's results → the guess. */
async function toShopConfirm(t: ReturnType<typeof setup>, send: ReturnType<typeof createTeachController>['send'], shown: Shown = SHOP_RESULTS) {
  await send({ type: 'address', text: 'sklep-test.pl' });
  await send({ type: 'no-login' });
  await send({ type: 'phrase1', text: 'bateria' });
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

/** A page of the shop without products: `body` between the header (with an empty cart) and the footer. */
const shopPage = (body: string, url = SHOP_HOME): Shown => ({
  url,
  html: `<!doctype html><html><body><header><form><input name="q"><button class="go">Szukaj</button></form>
    <a class="cart" href="/koszyk">Koszyk 0,00 zł</a></header><main>${body}</main>
    <footer><ul><li><a href="/dostawa">Dostawa</a></li><li><a href="/o-nas">O nas</a></li><li><a href="/kontakt">Kontakt</a></li></ul></footer></body></html>`,
});
const LOGIN_FORM = '<form action="/login"><input name="login"><input type="password" name="haslo"><button>Zaloguj</button></form>';

describe('createTeachController — the first search', { timeout: SLOW }, () => {
  async function atSearch(over: Partial<FakeOptions> = {}, atLogin?: Shown) {
    const t = setup(shopOptions(over));
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'sklep-test.pl' });
    if (atLogin) t.page.shown = atLogin;
    await c.send({ type: 'logged-in' });
    t.page.shown = shopPage('');
    return { t, c };
  }

  it('sends the phrase from the panel, and nothing else, from the page the field was on', async () => {
    const { t, c } = await atSearch({
      // What a page could try to slip in is left out.
      field: { selector: 'input[name="q"]', pageUrl: `${SHOP_HOME}?page=2&sid=DEMO#x`, query: '123456' } as Pointed,
    });
    await c.send({ type: 'phrase1', text: ' bateria ' });
    expect(t.page.begun).toEqual([{ kind: 'form', url: `${SHOP_HOME}?page=2`, inputSelector: 'input[name="q"]', query: 'bateria' }]);
    expect(t.last()).toMatchObject({ step: 'search-sent', busy: false, firstPhrase: 'bateria' });
    expect(JSON.stringify(t.states)).not.toContain('123456');
  });

  it('sends nothing before the user gives a phrase and points', async () => {
    const { t, c } = await atSearch();
    await c.send({ type: 'phrase1', text: 'b' });
    expect(t.page.log).toEqual([`load ${SHOP_HOME}`]);
    expect(t.page.begun).toEqual([]);
  });

  it('sends the search again with the button the user points at, and saves both', async () => {
    const { t, c } = await atSearch({
      button: { selector: 'button.go', pageUrl: `${SHOP_HOME}inna-strona` },
      route: (start) => ({ shown: { html: SHOP_RESULTS.html, url: 'https://sklep-test.pl/wyniki' }, outcome: start.kind === 'form' ? 'results' : 'nothing' }),
    });
    await c.send({ type: 'phrase1', text: 'bateria' });
    await c.send({ type: 'nothing-happened' });
    const withButton = { kind: 'form', url: SHOP_HOME, inputSelector: 'input[name="q"]', submitSelector: 'button.go' };
    expect(t.page.begun.at(-1)).toEqual({ ...withButton, query: 'bateria' });
    expect(t.page.log.filter((l) => l.startsWith('pointed'))).toEqual(['pointed field', 'pointed button']);
    t.page.shown = { html: SHOP_RESULTS.html, url: 'https://sklep-test.pl/wyniki' };
    await c.send({ type: 'results-visible' });
    await toSummary(c.send);
    await c.send({ type: 'save' });
    expect(t.upsert.mock.calls[0]![0].search).toEqual(withButton);
  });

  it.each([
    ['in a parameter', 'szukaj?opis=bateria+iphone&xyz=1', SHOP_HOME],
    ['in the parameter "fraza"', 'szukaj?fraza=bateria+iphone&xyz=1', `${SHOP_HOME}szukaj`],
    ['in the path', 'szukaj/bateria%20iphone', SHOP_HOME],
    ['in the path with a dash', 'szukaj/bateria-iphone', SHOP_HOME],
    ['in the path with a plus', 'szukaj/bateria+iphone', SHOP_HOME],
  ])('saves no address with an earlier phrase %s when the field was pointed at on that page', async (_name, path, saved) => {
    const field = { selector: 'input[name="q"]', pageUrl: SHOP_HOME };
    const wyniki = `${SHOP_HOME}wyniki?id=1`;
    const { t, c } = await atSearch({
      field,
      // Only the saved page has the field.
      route: (start) => ({ shown: { html: SHOP_RESULTS.html, url: wyniki }, outcome: start.kind === 'form' && start.url === saved ? 'results' : 'nothing' }),
    });
    await c.send({ type: 'phrase1', text: 'Bateria iPhone' });
    const few = parse(SHOP_RESULTS.html, SHOP_HOME);
    [...few.querySelectorAll('article.product')].slice(2).forEach((a) => a.remove());
    t.page.shown = { html: few.documentElement.outerHTML, url: SHOP_HOME + path };
    await c.send({ type: 'results-visible' });
    expect(t.last()).toMatchObject({ step: 'search', message: MSG_POPULAR_PHRASE });

    // The page of the first results is shown now, and the search is sent from it.
    field.pageUrl = cleanPageUrl(SHOP_HOME, t.page.shown.url);
    await c.send({ type: 'phrase1', text: 'ekran' });
    expect(t.page.begun.at(-1)).toMatchObject({ url: field.pageUrl, query: 'ekran' });
    t.page.shown = { html: SHOP_RESULTS.html, url: wyniki };
    await c.send({ type: 'results-visible' });
    await toSummary(c.send);
    expect(t.last()).toMatchObject({ step: 'summary', run: 2 });
    await c.send({ type: 'save' });
    const recipe = t.upsert.mock.calls[0]![0];
    expect(recipe.search).toEqual({ kind: 'form', url: saved, inputSelector: 'input[name="q"]' });
    expect(JSON.stringify(recipe)).not.toMatch(/bateria|iphone|ekran/i);
  });

  /** Searches `phrases` one after another; all but the last find too few products. Answers with what is saved. */
  async function savedSearch(phrases: string[], resultUrl: string, home = SHOP_HOME) {
    const t = setup(shopOptions({ field: { pageUrl: home, selector: 'input[name="q"]' } }));
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: home });
    await c.send({ type: 'no-login' });
    const html = SHOP_RESULTS.html.replaceAll(SHOP_HOME, home);
    const few = parse(html, home);
    [...few.querySelectorAll('article.product')].slice(2).forEach((a) => a.remove());
    for (const [i, phrase] of phrases.entries()) {
      await c.send({ type: 'phrase1', text: phrase });
      t.page.shown = i < phrases.length - 1 ? { html: few.documentElement.outerHTML, url: `${home}wyniki` } : { html, url: resultUrl };
      await c.send({ type: 'results-visible' });
    }
    await toSummary(c.send);
    await c.send({ type: 'save' });
    return t.upsert.mock.calls[0]![0].search;
  }

  it.each([
    ['the same phrase in the path', ['Bateria iPhone'], 'szukaj/bateria-iphone?q=bateria+iphone'],
    ['an earlier phrase in the path', ['Bateria iPhone', 'ekran'], 'szukaj/bateria-iphone?q=ekran'],
    ['an earlier phrase in a parameter', ['Bateria iPhone', 'ekran'], 'szukaj?q=ekran&fraza=bateria+iphone'],
  ])('saves no search address with %s', async (_name, phrases, path) => {
    expect(await savedSearch(phrases, SHOP_HOME + path)).toEqual({ kind: 'form', url: SHOP_HOME, inputSelector: 'input[name="q"]' });
  });

  it.each([
    ['a phrase', ['Bateria iPhone', 'ekran'], SHOP_HOME],
    ['short phrases', ['sz', 'uk', 's8'], SHOP_HOME],
    ['phrases in the name of the store', ['baterie', 'baterie'], 'https://baterie.pl/'],
  ])('still saves a plain search address after %s', async (_name, phrases, home) => {
    const url = `${home}szukaj?q=${phrases.at(-1)}&page=1`;
    expect(await savedSearch(phrases, url, home)).toEqual({ kind: 'url', template: `${home}szukaj?q={query}&page=1` });
  });

  it('takes no copy of the page before the user sees results', async () => {
    const { t, c } = await atSearch({ button: { selector: 'button.go', pageUrl: SHOP_HOME } });
    await c.send({ type: 'phrase1', text: 'bateria' });
    await c.send({ type: 'nothing-happened' });
    expect(t.page.log).not.toContain('snapshot');
    await c.send({ type: 'results-visible' });
    expect(t.page.log).toContain('snapshot');
  });

  it('forgets the button once the user points at a field again', async () => {
    const { t, c } = await atSearch({ button: { selector: 'button.go', pageUrl: SHOP_HOME } });
    await c.send({ type: 'phrase1', text: 'bateria' });
    await c.send({ type: 'nothing-happened' });
    t.page.failSnapshot = true; // the page has left the store
    await c.send({ type: 'results-visible' });
    expect(t.last()).toMatchObject({ step: 'search', message: MSG_NO_RESULTS_SEARCH });
    t.page.failSnapshot = false;
    await c.send({ type: 'phrase1', text: 'ekran' });
    expect(t.page.begun.at(-1)).toEqual({ kind: 'form', url: SHOP_HOME, inputSelector: 'input[name="q"]', query: 'ekran' });
  });

  it.each([
    ['a store that searches by address', 'https://sklep-test.pl/?s=bateria', { kind: 'url', template: 'https://sklep-test.pl/?s={query}' }],
    ['an address with an unknown parameter', 'https://sklep-test.pl/szukaj?q=bateria&xyz=1', { kind: 'form', url: SHOP_HOME, inputSelector: 'input[name="q"]' }],
  ])('saves %s', async (_name, url, search) => {
    const { t, c } = await atSearch();
    await c.send({ type: 'phrase1', text: 'bateria' });
    t.page.shown = { html: SHOP_RESULTS.html, url };
    await c.send({ type: 'results-visible' });
    await toSummary(c.send);
    await c.send({ type: 'save' });
    expect(t.upsert.mock.calls[0]![0].search).toEqual(search);
  });

  it('asks three times for a click that gives no field', async () => {
    const { t, c } = await atSearch({ field: null });
    await c.send({ type: 'phrase1', text: 'bateria' });
    expect(t.page.log.filter((l) => l === 'pointed field')).toHaveLength(3);
    expect(t.last()).toMatchObject({ step: 'search', busy: false, rounds: 0 });
    // Esc counts the same, and nothing is read then.
    t.page.log.length = 0;
    t.page.searchPicks = [false, false, false];
    await c.send({ type: 'phrase1', text: 'bateria' });
    expect(t.page.log.filter((l) => l !== 'stop-pick')).toEqual([]);
    expect(t.last()).toMatchObject({ step: 'search', busy: false });
    expect(t.page.begun).toEqual([]);
  });

  it('points again, at no cost, when the page drops the pick on its own', async () => {
    const { t, c } = await atSearch();
    t.page.searchPicks = ['superseded', 'superseded', 'superseded', 'superseded'];
    await c.send({ type: 'phrase1', text: 'bateria' });
    expect(t.last().step).toBe('search-sent');
    expect(t.page.begun).toHaveLength(1);
  });

  it('says whose page is shown while a click is waited for, until the store is back', async () => {
    const { t, c } = await atSearch();
    let click!: (r: PickResult) => void;
    t.page.searchPicks = [new Promise<PickResult>((resolve) => (click = resolve))];
    const pointing = c.send({ type: 'phrase1', text: 'bateria' });
    await vi.waitFor(() => expect(t.last().step).toBe('point-search'));
    const away = t.page.onAway!;
    away('nowy.test');
    await vi.waitFor(() => expect(t.last()).toMatchObject({ step: 'point-search', busy: true, away: 'nowy.test' }));
    away(null);
    await vi.waitFor(() => expect(t.last()).not.toHaveProperty('away'));
    click(true);
    await pointing;
    expect(t.last().step).toBe('search-sent');
    // A pick that is over has nothing more to say.
    const count = t.states.length;
    away('nowy.test');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(t.states).toHaveLength(count);
  });

  it.each(['cancel', 'closed'] as const)('%s while pointing gives the page back, and a late click sends nothing', async (type) => {
    const { t, c } = await atSearch();
    let click!: (r: PickResult) => void;
    t.page.searchPicks = [new Promise<PickResult>((resolve) => (click = resolve))];
    const pointing = c.send({ type: 'phrase1', text: 'bateria' });
    await vi.waitFor(() => expect(t.last().step).toBe('point-search'));
    await c.send({ type });
    expect(t.page.log).toContain('stop-pick');
    click(true);
    await pointing;
    expect(t.last().step).toBe('done');
    expect(t.page.log).not.toContain('pointed field');
    expect(t.page.begun).toEqual([]);
  });

  it('ends the step without reading the page when the search leaves the store', async () => {
    const { t, c } = await atSearch();
    t.page.onBegin = () => {
      t.page.log.length = 0;
      throw new Error('left the store');
    };
    await c.send({ type: 'phrase1', text: 'bateria' });
    expect(t.last()).toMatchObject({ step: 'search', busy: false, message: MSG_NO_RESULTS_SEARCH, firstPhrase: 'bateria' });
    expect(t.page.log).not.toContain('snapshot');
  });

  it('asks to log in again when more password fields came up instead of products', async () => {
    const { t, c } = await atSearch();
    await c.send({ type: 'phrase1', text: 'bateria' });
    t.page.shown = shopPage(LOGIN_FORM);
    await c.send({ type: 'results-visible' });
    expect(t.last()).toMatchObject({ step: 'login', stepNo: 2, busy: false, message: MSG_LOGIN_AGAIN });
  });

  it('does not take a login that is on every page of the store for a request to log in', async () => {
    const { t, c } = await atSearch({ onPick: () => {} });
    t.page.shown = shopPage(LOGIN_FORM);
    await c.send({ type: 'phrase1', text: 'bateria' });
    await c.send({ type: 'results-visible' });
    expect(t.states.some((s) => s.message === MSG_LOGIN_AGAIN)).toBe(false);
    // Nothing to read was found: the user is asked to point, as before.
    expect(t.states.some((s) => s.step === 'pick')).toBe(true);
  });

  it('does not count a login meant for browsers without scripts', async () => {
    const { t, c } = await atSearch({ onPick: () => {} });
    await c.send({ type: 'phrase1', text: 'bateria' });
    t.page.shown = shopPage(`<noscript>${LOGIN_FORM}</noscript>`);
    await c.send({ type: 'results-visible' });
    expect(t.states.some((s) => s.message === MSG_LOGIN_AGAIN)).toBe(false);
    expect(t.states.some((s) => s.step === 'pick')).toBe(true);
  });

  it('asks to log in again when a login page took the place of the one with the field', async () => {
    const { t, c } = await atSearch();
    t.page.onBegin = () => {
      t.page.shown = shopPage(LOGIN_FORM, `${SHOP_HOME}logowanie`);
      throw new SearchFieldMissing();
    };
    await c.send({ type: 'phrase1', text: 'bateria' });
    expect(t.last()).toMatchObject({ step: 'login', busy: false, message: MSG_LOGIN_AGAIN });
    t.page.onBegin = () => {
      t.page.shown = shopPage('');
      throw new SearchFieldMissing();
    };
    await c.send({ type: 'logged-in' });
    await c.send({ type: 'phrase1', text: 'bateria' });
    expect(t.last()).toMatchObject({ step: 'search', busy: false, message: MSG_NO_RESULTS_SEARCH });
  });

  it('reads the products even when a login window came up with them', async () => {
    const { t, c } = await atSearch();
    await c.send({ type: 'phrase1', text: 'bateria' });
    t.page.shown = { ...SHOP_RESULTS, html: SHOP_RESULTS.html.replace('<main>', `${LOGIN_FORM}<main>`) };
    await c.send({ type: 'results-visible' });
    expect(t.last()).toMatchObject({ step: 'confirm', reading: { count: 5 } });
  });

  /** Searches `phrase`, is shown `login` instead of products and says again that the login is done. */
  async function loginAgain({ t, c }: Awaited<ReturnType<typeof atSearch>>, phrase: string, login: string, after?: Shown): Promise<void> {
    t.page.shown = shopPage('');
    await c.send({ type: 'phrase1', text: phrase });
    t.page.shown = shopPage(LOGIN_FORM, login);
    await c.send({ type: 'results-visible' });
    expect(t.last().step).toBe('login');
    if (after) t.page.shown = after;
    await c.send({ type: 'logged-in' });
  }
  async function savedLogin({ t, c }: Awaited<ReturnType<typeof atSearch>>): Promise<string> {
    t.page.shown = shopPage('');
    await c.send({ type: 'phrase1', text: 'bateria' });
    t.page.shown = { ...SHOP_RESULTS };
    await c.send({ type: 'results-visible' });
    await toSummary(c.send);
    await c.send({ type: 'save' });
    return t.upsert.mock.calls[0]![0].loginUrl;
  }

  it('takes the login page of a later login when the first one showed none, and keeps it from then on', async () => {
    const at = await atSearch();
    await loginAgain(at, 'lcd iphone', `${SHOP_HOME}logowanie?sid=DEMO`, shopPage('', `${SHOP_HOME}callback?code=DEMO#token`));
    await loginAgain(at, 'lcd iphone', `${SHOP_HOME}konto/zmien-haslo`);
    expect(await savedLogin(at)).toBe(`${SHOP_HOME}logowanie`);
  });

  it('keeps a login form on the home page as the login page, also after a later login', async () => {
    const at = await atSearch({}, shopPage(LOGIN_FORM));
    await loginAgain(at, 'lcd iphone', `${SHOP_HOME}konto/zmien-haslo`);
    expect(await savedLogin(at)).toBe(SHOP_HOME);
  });

  it.each([
    ['in the path', 'szukaj/LCD%20iPhone'],
    ['in a parameter that would be left out', 'szukaj?q=lcd+iphone'],
    ['in a return address', 'logowanie?back=%2Fszukaj%3Fq%3Dlcd%2Biphone'],
  ])('takes no login page with a phrase %s, also one searched for earlier', async (_name, path) => {
    const at = await atSearch();
    await loginAgain(at, 'lcd iphone', SHOP_HOME + path);
    // Still the last page with a password when the store asks after another phrase.
    await loginAgain(at, 'ekran', SHOP_HOME + path);
    expect(await savedLogin(at)).toBe(SHOP_HOME);
  });
});

describe('createTeachController — the login page', { timeout: SLOW }, () => {
  const HOME = 'https://shop.invalid/';
  /** The whole wizard on a store that shows `pages` in the login step; answers with the saved recipe. */
  async function teach(answer: 'logged-in' | 'no-login', pages: Shown[], reteach?: StoreRecipe): Promise<StoreRecipe> {
    const t = setup(shopOptions({ field: { pageUrl: HOME, selector: 'input[name="q"]' } }));
    const c = createTeachController(t.deps, reteach ? { kind: 'reteach', recipe: reteach } : { kind: 'new' });
    if (reteach) await c.send({ type: 'name', text: reteach.name });
    else await c.send({ type: 'address', text: 'shop.invalid' });
    for (const p of pages) t.page.shown = p;
    await c.send({ type: answer });
    await c.send({ type: 'phrase1', text: 'bateria' });
    t.page.shown = { html: SHOP_RESULTS.html.replaceAll(SHOP_HOME, HOME), url: `${HOME}szukaj?q=bateria` };
    await c.send({ type: 'results-visible' });
    await toSummary(c.send);
    await c.send({ type: 'save' });
    return t.upsert.mock.calls[0]![0];
  }
  const LOGIN = shopPage(LOGIN_FORM, `${HOME}logowanie?back=x`);
  const CALLBACK = shopPage('', `${HOME}callback?code=DEMO#token`);

  it('is the page with the password, not the one the store shows after the login', async () => {
    const r = await teach('logged-in', [LOGIN, CALLBACK]);
    expect(r.loginUrl).toBe(`${HOME}logowanie`);
    expect(JSON.stringify(r)).not.toMatch(/DEMO|token/);
  });

  it('is the home page when no page with a password was seen', async () => {
    const r = await teach('logged-in', [CALLBACK]);
    expect(r.loginUrl).toBe(HOME);
    expect(JSON.stringify(r)).not.toMatch(/callback|DEMO|token/);
  });

  it('is the home page of a store that needs no login', async () => {
    expect((await teach('no-login', [LOGIN, CALLBACK])).loginUrl).toBe(HOME);
  });

  it('is learned anew when the store is taught again', async () => {
    const old = { ...(await teach('logged-in', [LOGIN])), loginUrl: `${HOME}moje-konto` };
    expect((await teach('logged-in', [LOGIN, CALLBACK], old)).loginUrl).toBe(`${HOME}logowanie`);
    // It may be an address from after a login, so it is not kept.
    expect((await teach('logged-in', [CALLBACK], old)).loginUrl).toBe(HOME);
  });
});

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
    const t = setup(shopOptions({ field: { pageUrl: `${SHOP_HOME}?${tracking}`, selector: 'input[name="q"]' } }));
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
    const t = setup(shopOptions({ field: { pageUrl: SHOP_HOME, selector: longField } }));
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
        field: { pageUrl: 'https://inny-sklep.pl/', selector: 'input[name="q"]' },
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

  it('claims no save the registry refused, and cleans up at the end', async () => {
    const t = setup(shopOptions());
    t.upsert.mockImplementation(() => false);
    const c = createTeachController(t.deps, { kind: 'new' });
    await toShopConfirm(t, c.send);
    await toSummary(c.send);
    await c.send({ type: 'save' });
    expect(t.upsert).toHaveBeenCalledTimes(1);
    expect(t.last()).toMatchObject({ step: 'failed', busy: false });
    expect(t.onDiscard).not.toHaveBeenCalled();
    await c.send({ type: 'cancel' });
    expect(t.onDiscard).toHaveBeenCalledWith('u-sklep-test-pl', false);
  });

  it('stays at the summary while the disk refuses, and saves on another try', async () => {
    const t = setup(shopOptions());
    let refusals = 1;
    t.upsert.mockImplementation(() => {
      if (refusals-- > 0) throw new Error('dysk pełny');
      return true;
    });
    const c = createTeachController(t.deps, { kind: 'new' });
    await toShopConfirm(t, c.send);
    await toSummary(c.send);
    await c.send({ type: 'save' });
    expect(t.last()).toMatchObject({ step: 'summary', busy: false, message: MSG_SAVE_FAILED });
    expect(t.states.some((s) => s.step === 'done')).toBe(false);
    // Two clicks in a row are one save.
    await Promise.all([c.send({ type: 'save' }), c.send({ type: 'save' })]);
    expect(t.upsert).toHaveBeenCalledTimes(2);
    expect(t.last().step).toBe('done');
    await c.send({ type: 'closed' });
    expect(t.onDiscard).not.toHaveBeenCalled();
  });

  it('cleans up when it is given up after a save that failed', async () => {
    const t = setup(shopOptions());
    t.upsert.mockImplementation(() => {
      throw new Error('dysk pełny');
    });
    const c = createTeachController(t.deps, { kind: 'new' });
    await toShopConfirm(t, c.send);
    await toSummary(c.send);
    await c.send({ type: 'save' });
    await c.send({ type: 'cancel' });
    expect(t.onDiscard).toHaveBeenCalledTimes(1);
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
        field: { pageUrl: NEW_HOME, selector: 'input[name="q"]' },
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
      registry: { hasHost: (url) => url.includes('sklep-test.com.pl'), takenBy: () => undefined, upsert: vi.fn(() => true) },
    });
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'sklep-test.pl' });
    expect(t.last()).toMatchObject({ step: 'address', busy: false, message: MSG_ALREADY_KNOWN });
  });

  it('opens no page of a store that would take the place of another one, also after a move', async () => {
    const takenBy = (url: string): string | undefined => (url.includes('sklep.test.pl') ? 'Pierwsza' : undefined);
    const t = setup(shopOptions({ movedTo: chain({ 'stary.pl': 'sklep.test.pl' }) }), { registry: { hasHost: () => false, takenBy, upsert: vi.fn(() => true) } });
    const c = createTeachController(t.deps, { kind: 'new' });
    await c.send({ type: 'address', text: 'sklep.test.pl' });
    expect(t.last()).toMatchObject({ step: 'address', busy: false, message: takenMessage('Pierwsza') });
    expect(loads(t)).toEqual([]);
    await c.send({ type: 'address', text: 'stary.pl' });
    expect(t.last()).toMatchObject({ step: 'address', busy: false, message: takenMessage('Pierwsza') });
    expect(loads(t)).toEqual(['load https://stary.pl/']);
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

  it('says why the program did not open the address, also after a move', async () => {
    const t = setup(shopOptions({ movedTo: chain({ 'sklep.pl': 'sklep.com.pl' }) }));
    const load = t.page.load.bind(t.page);
    t.page.load = async (url) => (url === 'https://sklep.com.pl/' ? { ok: false, title: '', refused: 'powód' } : load(url));
    const c = createTeachController(t.deps, { kind: 'new' });
    for (const text of ['sklep.pl', 'sklep.com.pl']) {
      await c.send({ type: 'address', text });
      expect(t.last()).toMatchObject({ step: 'address', busy: false, message: 'powód' });
    }
    t.page.failLoad = true;
    await c.send({ type: 'address', text: 'inny.pl' });
    expect(t.last().message).toBe(MSG_LOAD_FAILED);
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
      registry: { hasHost: (url) => url.includes('sklep.com.pl'), takenBy: () => undefined, upsert: vi.fn(() => true) },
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
  field: { pageUrl: CCS_HOME, selector: 'input[name="s"]' },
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
    await c.send({ type: 'phrase1', text: 'lcd' });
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
    await c.send({ type: 'phrase1', text: 'lcd' });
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
    await c.send({ type: 'phrase1', text: 'lcd iphone 13' });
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
    expect(r.loginUrl).toBe(MC_HOME);
    expect(r.name).toBe('Mój Mar-Cell');
    expect(r.vatMode).toBe('netto');
    expect(sanitizeRecipes([r], isSelector)).toEqual([r]);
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
