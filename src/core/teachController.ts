// Drives the store-teaching wizard: feeds events to the pure reducer (teachFlow) and runs its effects against
// an abstract store page, answering with events. Holds the recipe draft, the proposal lists and both trial pages.
// The phrase typed in step 3 lives only in memory here: it is used to find it in the result address, never saved.
import { CHALLENGE_SELECTORS, type SearchStart } from './adapter';
import { type CardGuess, badgeFromPick, cardFromPicks, fieldFromPick, guessCards } from './guess';
import { type CardRun, adapterFromRecipe } from './recipeAdapter';
import { type StoreRegistry, recipeIdForHost, sanitizeRecipes } from './recipeStore';
import {
  NONSENSE_QUERY,
  type RunProblem,
  type SearchObservation,
  checkRun,
  findEmptySelector,
  findLoggedInSelector,
  priceRate,
  searchFromObservation,
} from './teachChecks';
import {
  CURRENCY_SIGN,
  type CheckResult,
  type Draft,
  NO_PRICE,
  type Trial,
  askOf,
  atPath,
  buildRecipe,
  draftFromGuess,
  hostName,
  markOf,
  pathOf,
  readTrial,
  readingOf,
  sameElements,
  storePageOr,
} from './teachDraft';
import { type FixTarget, type TeachEffect, type TeachEvent, type TeachState, initialTeachState, normalizeAddress, teachReduce } from './teachFlow';
import { labelledVat, parsePrice } from '../shared/price';
import type { RecipeFields, RecipeLogin, RecipeSearch, StoreRecipe } from '../shared/recipe';
import type { Currency, VatMode } from '../shared/types';

export interface TeachPage {
  /**
   * `url`: the address the page ended up on, after any redirect. `movedTo`: the https start page of another site the
   * page wanted to go to; it was not let through.
   */
  load(url: string): Promise<{ ok: boolean; title: string; url?: string; movedTo?: string }>;
  snapshot(): Promise<{ html: string; url: string }>;
  /** Zaczyna nasłuch szukania; `stop()` oddaje to, co zaobserwowano (albo null). */
  watchSearch(): Promise<void>;
  stopWatch(): Promise<Omit<SearchObservation, 'resultUrl'> | null>;
  /**
   * Wykonuje wyszukanie jak przy zwykłym szukaniu i czeka na `card` (albo upływ czasu). With `settleMs` no card
   * is expected: it answers once the page has loaded and `settleMs` passed (a verification is still noticed).
   */
  search(start: SearchStart, card: string, timeoutMs: number, opts?: { settleMs: number }): Promise<'results' | 'nothing' | 'challenge'>;
  /** Zaznacza pierwszą kartę i podane pola; null zdejmuje zaznaczenie. */
  highlight(mark: { card: string; fields: string[] } | null): Promise<void>;
  /**
   * Czeka na kliknięcie użytkownika; wskazany element dostaje atrybut `data-wc-pick="1"`. false = przerwane
   * (Esc); 'superseded' = a later pick or `stopPick` took over, or the page was replaced: no click happened.
   */
  pick(): Promise<boolean | 'superseded'>;
  /** Ends a pick that is still waiting, so the page works as usual again; its `pick()` answers 'superseded'. */
  stopPick(): Promise<void>;
}

export interface TeachTiming {
  /** How long `page.search` may wait for the cards. */
  searchTimeoutMs: number;
  /** How long the nonsense search of the empty-results check looks at the loaded page. */
  emptySettleMs: number;
  /** How often the page is looked at while the store asks for verification. */
  challengePollMs: number;
  /** How long to wait for the user to pass a verification before giving up on that search. */
  challengeTimeoutMs: number;
  wait: (ms: number) => Promise<void>;
}

export interface TeachDeps {
  page: TeachPage;                                           // widok hurtowni
  guestSearch: (start: SearchStart, card: string) => Promise<{ html: string; url: string } | null>;  // null = weryfikacja/błąd
  parse: (html: string, url: string) => Document;
  /** Whether a selector can be used at all; the same check that loading stores.json makes. */
  isSelector: (s: string) => boolean;
  registry: Pick<StoreRegistry, 'hasHost' | 'upsert'>;
  preferVat: 'netto' | 'brutto';
  now: () => Date;
  onState: (s: TeachState) => void;
  onDiscard: (storeId: string | null, reteach: boolean) => void;
  saveDiagnostics: () => void;                               // w main: istniejące `saveForDiagnostics` (wyeksportować z storeWindows.ts)
  timing?: Partial<TeachTiming>;
}

export const DEFAULT_TEACH_TIMING: TeachTiming = {
  searchTimeoutMs: 20_000,
  emptySettleMs: 3_000,
  challengePollMs: 2_000,
  challengeTimeoutMs: 5 * 60_000,
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

export const NOTE_NO_EMPTY_MARKER =
  'Nie umiem rozpoznać pustych wyników — przy braku trafień zobaczysz »nic nie znaleziono albo strona się zmieniła«.';
export const NOTE_NO_LOGIN_MARKER =
  'Nie umiem sprawdzić, czy jesteś zalogowany — przy wynikach będzie dopisek »logowanie niesprawdzane«.';
export const NOTE_VAT_UNKNOWN = 'Nie wiem, czy ceny są netto, czy brutto — będą pokazywane osobno.';
export const NOTE_NO_AVAILABILITY = 'Dostępności nie widać na liście — będzie »nieznana«.';

const MIN_CARDS = { 1: 3, 2: 1 } as const;
const GUEST_MIN_PRICE_RATE = 0.8;
const MAX_NAME = 80;
/** How often a pick the page dropped on its own (page replaced) is started again before it counts as a miss. */
const MAX_PICK_RESTARTS = 5;
/** How many times in a row a store may send the wizard to another address. */
const MAX_MOVES = 3;
const PRICE_DEFAULTS = { currency: 'PLN', vatMode: 'nieznane' } as const;

type Mode = { kind: 'new' } | { kind: 'reteach'; recipe: StoreRecipe };
/** A proposed change to the draft. */
type Patch = (d: Draft) => Draft;

export function createTeachController(deps: TeachDeps, mode: Mode): { send(e: TeachEvent): Promise<void> } {
  const { page } = deps;
  const timing: TeachTiming = { ...DEFAULT_TEACH_TIMING, ...deps.timing };
  const reteach = mode.kind === 'reteach' ? mode.recipe : null;

  let state = initialTeachState(reteach ? 'reteach' : 'new', reteach?.homeUrl);
  let homeUrl = reteach?.homeUrl ?? '';
  let storeId: string | null = reteach?.id ?? null;
  let startUrl = reteach?.loginUrl ?? '';
  let loginUrl = startUrl;
  let watching = false;
  let saved = false;

  let firstPhrase: string | undefined;   // step 3's phrase: memory only
  let search: RecipeSearch | undefined;
  let draft: Draft | null = null;
  let guesses: CardGuess[] = [];
  let currency: Currency = reteach?.currency ?? 'PLN';
  let currencyChosen = false;
  let vatMode: VatMode = 'nieznane';
  const trials: { 1?: Trial; 2?: Trial } = {};
  let proposals = new Map<FixTarget, Patch[]>();
  let checks: CheckResult | null = null;
  /** Counts picks started and picks left: a pick answering under an older number is no longer asked for. */
  let pickGen = 0;

  const finished = (): boolean => state.step === 'done';
  const minCards = (run: 1 | 2): number => MIN_CARDS[run];
  const read = (d: Draft, t: Trial): CardRun => readTrial(d, t, homeUrl, currency, vatMode);

  async function snapshot(): Promise<Trial | null> {
    try {
      const s = await page.snapshot();
      return { doc: deps.parse(s.html, s.url), url: s.url };
    } catch {
      return null;
    }
  }

  async function quietly(f: () => Promise<unknown>): Promise<void> {
    try {
      await f();
    } catch {
      // The page view went away: nothing to show it on.
    }
  }

  async function stopWatching(): Promise<Omit<SearchObservation, 'resultUrl'> | null> {
    if (!watching) return null;
    watching = false;
    try {
      return await page.stopWatch();
    } catch {
      return null;
    }
  }

  /** Takes the price currency from the page, unless the user already chose one. */
  function adoptCurrency(run: CardRun): void {
    const text = run.products[0]?.price.text ?? '';
    if (!currencyChosen && CURRENCY_SIGN.test(text)) currency = parsePrice(text, PRICE_DEFAULTS).currency;
  }

  /** A new page was read: proposals start over. */
  function newTrial(run: 1 | 2, t: Trial): void {
    trials[run] = t;
    proposals = new Map();
  }

  async function answerRead(d: Draft | null, run: CardRun | null, problem?: RunProblem | 'no-results'): Promise<void> {
    const reading = d && run ? readingOf(run, d) : null;
    if (d && run && reading) adoptCurrency(run);
    await send({
      type: 'read',
      reading,
      ...(problem ? { problem } : {}),
      ...(d && run && reading ? { ask: askOf(run, d) } : {}),
    });
  }

  function startFor(query: string): SearchStart | null {
    if (!search || !draft) return null;
    const probe = buildRecipe({
      id: storeId ?? 'teach', name: 'teach', homeUrl, loginUrl, taughtAt: '', currency, vatMode, search, draft,
      checks: { empty: { unsure: true }, login: { mode: 'unknown' }, priceRate: 0 },
    });
    return adapterFromRecipe(probe).startSearch(query);
  }

  // --- effects -------------------------------------------------------------------------------------------

  /** Loads `url`; the page title and the https start page of where the store ended up or wants to go, or null. */
  async function loadHome(url: string): Promise<{ home: string; title: string; moved: boolean } | null> {
    try {
      const r = await page.load(url);
      if (r.movedTo !== undefined) {
        const to = normalizeAddress(r.movedTo);
        return 'url' in to && to.url !== url ? { home: to.url, title: '', moved: true } : null;
      }
      if (!r.ok) return null;
      const final = new URL(r.url ?? url);
      if (final.protocol !== 'https:') return null;
      const home = `https://${final.host}/`;
      return { home, title: r.title.trim(), moved: recipeIdForHost(home) !== recipeIdForHost(url) };
    } catch {
      return null;
    }
  }

  async function onLoad(address: string): Promise<void> {
    let url = address;
    for (let moves = 0; moves <= MAX_MOVES; moves++) {
      if (deps.registry.hasHost(url)) return send({ type: 'loaded', ok: true, alreadyKnown: true });
      const loaded = await loadHome(url);
      if (finished()) return; // cancelled meanwhile: nothing may be opened any more
      if (!loaded) break;
      if (loaded.moved) {
        // The store lives at another address (sklep.pl → sklep.com.pl): its cards link there, so learn it there.
        // Opened again at that address, so the page (and the user's login) belongs to that store.
        url = loaded.home;
        continue;
      }
      const { home, title } = loaded;
      homeUrl = home;
      storeId = recipeIdForHost(home);
      startUrl = loginUrl = home;
      return send({ type: 'loaded', ok: true, name: (title || hostName(home)).slice(0, MAX_NAME), host: new URL(home).host });
    }
    await send({ type: 'loaded', ok: false });
  }

  async function onWatchSearch(): Promise<void> {
    if (watching) await stopWatching();
    try {
      await page.watchSearch();
    } catch {
      watching = false;
      return;
    }
    if (finished()) {
      // Cancelled while the watch was starting: the discard found nothing to stop, so stop it here.
      await quietly(() => page.stopWatch());
      watching = false;
      return;
    }
    watching = true;
  }

  async function onGuess(): Promise<void> {
    const observed = await stopWatching();
    const shot = await snapshot();
    if (!observed || !shot) return answerRead(null, null, 'no-results');
    firstPhrase = observed.query;
    search = searchFromObservation({ ...observed, resultUrl: shot.url });
    newTrial(1, shot);
    guesses = guessCards(shot.doc, shot.url, observed.query, { preferVat: deps.preferVat });
    const tried = guesses.map((g) => {
      const d = draftFromGuess(g);
      const run = read(d, shot);
      return { d, run, problem: checkRun(run, minCards(1)) };
    });
    const passing = tried.find((x) => x.problem === null);
    if (!passing && tooFew(shot, observed.query)) {
      draft = null;
      return answerRead(null, null, 'too-few');
    }
    const best = passing ?? tried[0];
    draft = best?.d ?? null;
    await answerRead(best?.d ?? null, best?.run ?? null, best?.problem ?? undefined);
  }

  /** The best list on the page, looking at short ones too, has fewer products than learning needs. */
  function tooFew(t: Trial, query: string): boolean {
    const top = guessCards(t.doc, t.url, query, { preferVat: deps.preferVat, minCards: 1 })[0];
    if (!top) return false;
    const n = read(draftFromGuess(top), t).products.length;
    return n > 0 && n < minCards(1);
  }

  /**
   * Proposals for a target, made once per trial page; each is taken off the list when shown. A proposal is a
   * change to the draft as it is when shown (only the price, or only the card group), so earlier corrections stay.
   */
  function proposalList(target: FixTarget): Patch[] {
    let list = proposals.get(target);
    if (list) return list;
    const d = draft;
    list = [];
    if (d && target === 'price') {
      const g = guesses.find((x) => x.card === d.card);
      for (const p of g?.prices ?? []) {
        if (p.read.selector !== d.fields.price.selector) list.push((x) => ({ ...x, fields: { ...x.fields, price: p.read }, priceVat: p.vat }));
      }
    } else if (target === 'cards') {
      for (const g of guesses) if (g.card !== d?.card) list.push(() => draftFromGuess(g));
    }
    // A name or availability is guessed once per card: nothing else to offer, the user points instead.
    proposals.set(target, list);
    return list;
  }

  /** The card changed: lists made for the old card's fields no longer apply. */
  function cardChanged(): void {
    const cards = proposals.get('cards');
    proposals = new Map(cards ? [['cards', cards]] : []);
  }

  async function onNextProposal(target: FixTarget): Promise<void> {
    const trial = trials[state.run];
    const list = proposalList(target);
    while (trial && draft && list.length > 0) {
      const next = list.shift()!(draft);
      const run = read(next, trial);
      if (checkRun(run, minCards(state.run)) !== null) continue;
      if (next.card !== draft.card) cardChanged();
      draft = next;
      return answerRead(next, run);
    }
    await answerRead(null, null);
  }

  /** The wizard is still waiting for the pick numbered `gen`, at `target`. */
  function stillPicking(gen: number, target: FixTarget): boolean {
    return gen === pickGen && state.step === 'pick' && state.pickTarget === target;
  }

  /**
   * One click on the page, or null for a miss. Throws StalePick once the wizard no longer waits for this pick
   * (the user moved on, a newer pick started, the wizard ended): its answer, even a late click, is dropped.
   * A pick the page dropped on its own (page replaced) is started again: no click happened, so no miss.
   */
  async function pickOnce(gen: number, target: FixTarget): Promise<{ trial: Trial; picked: Element[] } | null> {
    for (let restarts = 0; ; restarts++) {
      let answer: boolean | 'superseded';
      try {
        answer = await page.pick();
      } catch {
        answer = 'superseded';
      }
      if (!stillPicking(gen, target)) throw new StalePick();
      if (answer === 'superseded' && restarts < MAX_PICK_RESTARTS) continue;
      if (answer !== true) return null;
      const shot = await snapshot();
      if (!stillPicking(gen, target)) throw new StalePick();
      if (!shot) return null;
      return { trial: shot, picked: [...shot.doc.querySelectorAll('[data-wc-pick="1"]')] };
    }
  }

  /** A click that gives nothing usable is a missed click: the flow counts a round and asks to point again. */
  async function onPick(target: FixTarget): Promise<void> {
    const gen = ++pickGen;
    const run = state.run;
    let next: { draft: Draft; trial: Trial } | null;
    try {
      next = target === 'cards' ? await pickCards(run, gen) : await pickField(target, gen);
    } catch (e) {
      if (e instanceof StalePick) return;
      throw e;
    }
    if (!stillPicking(gen, target)) return;
    if (!next) return send({ type: 'pick-missed' });
    const result = read(next.draft, next.trial);
    // A pointed reading must pass the run checks, or saving would be refused later anyway.
    const problem = checkRun(result, minCards(run));
    if (problem === 'few-prices' && target !== 'price') {
      // The pointed part is right, only the prices are not read: keep it and point at the price.
      adoptPicked(run, next);
      return send({ type: 'pick-missed', target: 'price' });
    }
    if (problem) return send({ type: 'pick-missed' });
    adoptPicked(run, next);
    await answerRead(next.draft, result);
  }

  function adoptPicked(run: 1 | 2, next: { draft: Draft; trial: Trial }): void {
    if (draft?.card !== next.draft.card) cardChanged();
    draft = next.draft;
    trials[run] = next.trial;
  }

  async function pickField(target: FixTarget, gen: number): Promise<{ draft: Draft; trial: Trial } | null> {
    if (!draft || target === 'wrong-results') return null;
    const shot = await pickOnce(gen, target);
    if (!draft) return null;
    const el = shot?.picked[0];
    if (!shot || !el) return null;
    // Availability may also be a badge that only unavailable products carry, clicked on any of them.
    const field =
      fieldFromPick(shot.trial.doc, draft.card, el) ?? (target === 'availability' ? badgeFromPick(shot.trial.doc, draft.card, el) : null);
    if (!field) return null;
    const fields: RecipeFields = { ...draft.fields };
    if (target === 'title') fields.title = field;
    else if (target === 'price') fields.price = field;
    else fields.availability = field;
    const priceVat = target === 'price' ? labelledVat(el.textContent ?? '') : draft.priceVat;
    return { draft: { ...draft, fields, priceVat }, trial: shot.trial };
  }

  /** The user points at the first product's name, then the second's: the card comes from the two. */
  async function pickCards(run: 1 | 2, gen: number): Promise<{ draft: Draft; trial: Trial } | null> {
    const one = await pickOnce(gen, 'cards');
    const firstEl = one?.picked[0];
    if (!one || !firstEl) return null;
    const firstPath = pathOf(firstEl);
    const two = await pickOnce(gen, 'cards');
    if (!two) return null;
    const { doc, url } = two.trial;
    const second = two.picked.find((el) => pathOf(el).join('/') !== firstPath.join('/'));
    const first = atPath(doc, firstPath);
    if (!first || !second) return null;
    const card = cardFromPicks(doc, first, second);
    if (!card) return null;
    const title = fieldFromPick(doc, card, first);
    const owner = [...doc.querySelectorAll(card)].find((c) => c.contains(first));
    const link = first.closest('a[href]') ?? first.querySelector('a[href]') ?? owner?.querySelector('a[href]') ?? null;
    const urlField = link ? fieldFromPick(doc, card, link) : null;
    if (!title || !urlField) return null;
    // Price, availability and picture from a guess over the same cards; otherwise the price read so far.
    const phrase = run === 1 ? firstPhrase : state.phrase;
    const same = guessCards(doc, url, phrase ?? '', { preferVat: deps.preferVat, minCards: 1 }).find((g) => sameElements(doc, g.card, card));
    const base: Draft = same ? draftFromGuess(same) : { card, fields: { title, url: urlField, price: draft?.fields.price ?? NO_PRICE }, priceVat: draft?.priceVat ?? null };
    if (same) guesses = [...guesses.filter((g) => g.card !== same.card), { ...same, card }];
    return {
      draft: { ...base, card, fields: { ...base.fields, title, url: { selector: urlField.selector, attr: 'href' } } },
      trial: two.trial,
    };
  }

  async function onSearch(run: 1 | 2, query: string | undefined): Promise<void> {
    const start = startFor(query ?? firstPhrase ?? '');
    if (!start || !draft) return answerRead(null, null, 'no-results');
    const outcome = await searchOutcome(start, draft.card);
    if (finished()) return;
    const shot = outcome === 'results' ? await snapshot() : null;
    if (!shot) return answerRead(null, null, 'no-results');
    newTrial(run, shot);
    const result = read(draft, shot);
    const problem = checkRun(result, minCards(run));
    // Run 2 that does not pass asks for another part; run 1's problems the flow handles itself.
    if (run === 2 && problem) return answerRead(null, null, problem);
    await answerRead(draft, result, problem ?? undefined);
  }

  /** `page.search`, waiting out a verification the user solves on the page; always ends with challenge off. */
  async function searchOutcome(start: SearchStart, card: string, opts?: { settleMs: number }): Promise<'results' | 'nothing'> {
    const attempt = async (): Promise<'results' | 'nothing' | 'challenge'> => {
      try {
        return await page.search(start, card, timing.searchTimeoutMs, opts);
      } catch {
        return 'nothing';
      }
    };
    const first = await attempt();
    if (first !== 'challenge') return first;
    await send({ type: 'challenge', on: true });
    let outcome: 'results' | 'nothing' = 'nothing';
    const since = deps.now().getTime();
    // Wall time, including the time spent inside `page.search`.
    const waiting = (): boolean => !finished() && deps.now().getTime() - since < timing.challengeTimeoutMs;
    while (waiting()) {
      await timing.wait(timing.challengePollMs);
      const shot = await snapshot();
      if (!shot || CHALLENGE_SELECTORS.some((s) => shot.doc.querySelector(s))) continue;
      if (hasCard(shot.doc, card)) {
        outcome = 'results';
        break;
      }
      const again = await attempt();
      if (again !== 'challenge') {
        outcome = again;
        break;
      }
    }
    await send({ type: 'challenge', on: false });
    return outcome;
  }

  async function onRunChecks(): Promise<void> {
    const t1 = trials[1];
    const t2 = trials[2];
    // Never a summary without computed checks: it would offer saving a store that was not checked.
    if (!draft || !t1 || !t2) return send({ type: 'checked', notes: [], failed: true });
    const d = draft;
    const empty = await emptyCheck(d, [t1.doc, t2.doc]);
    if (finished()) return;
    const login = await loginCheck(d, [t1.doc, t2.doc]);
    if (finished()) return;
    const run1 = read(d, t1);
    const run2 = read(d, t2);
    checks = { empty, login, priceRate: Math.min(priceRate(run1), priceRate(run2)) };
    // Never offer saving a store that the next start would skip (a selector too long, ...) or would search
    // otherwise than it was just checked (an address that is not this store's, or not safe to save).
    const recipe = recipeToSave();
    const [kept] = recipe ? sanitizeRecipes([recipe], deps.isSelector) : [];
    if (!recipe || !kept || JSON.stringify(kept.search) !== JSON.stringify(recipe.search)) {
      checks = null;
      return send({ type: 'checked', notes: [], failed: true });
    }
    const notes = [
      ...('unsure' in empty ? [NOTE_NO_EMPTY_MARKER] : []),
      ...(login.mode === 'unknown' ? [NOTE_NO_LOGIN_MARKER] : []),
      ...(vatMode === 'nieznane' ? [NOTE_VAT_UNKNOWN] : []),
      ...(d.fields.availability ? [] : [NOTE_NO_AVAILABILITY]),
    ];
    await send({ type: 'checked', notes, summary: { run1: run1.products.length, run2: run2.products.length, vatMode } });
  }

  /** Searches nonsense and looks for the "nothing found" sign that the result pages lack. */
  async function emptyCheck(d: Draft, resultDocs: Document[]): Promise<StoreRecipe['empty']> {
    const start = startFor(NONSENSE_QUERY);
    if (!start) return { unsure: true };
    // No card will come: waiting the full search time for one would only hold the step up.
    await searchOutcome(start, d.card, { settleMs: timing.emptySettleMs });
    if (finished()) return { unsure: true };
    const shot = await snapshot();
    const selector = shot ? findEmptySelector(shot.doc, resultDocs) : null;
    return selector ? { selector } : { unsure: true };
  }

  /** Only when the user said they are logged in: the first search as a guest decides the marker and `requiresLogin`. */
  async function loginCheck(d: Draft, loggedDocs: Document[]): Promise<RecipeLogin> {
    if (state.loginAnswer !== 'logged-in') return { mode: 'none' };
    const start = startFor(firstPhrase ?? '');
    let guest: { html: string; url: string } | null = null;
    try {
      guest = start ? await deps.guestSearch(start, d.card) : null;
    } catch {
      guest = null;
    }
    if (!guest) return { mode: 'unknown' };
    const guestTrial: Trial = { doc: deps.parse(guest.html, guest.url), url: guest.url };
    const run = read(d, guestTrial);
    const requiresLogin = run.products.length === 0 || priceRate(run) < GUEST_MIN_PRICE_RATE;
    const selector = findLoggedInSelector(loggedDocs, guestTrial.doc);
    return selector ? { mode: 'detected', selector, requiresLogin } : { mode: 'unknown' };
  }

  /** The recipe as saving would write it now; null before everything is known. */
  function recipeToSave(): StoreRecipe | null {
    if (!draft || !search || !checks || !storeId) return null;
    const name = (state.name ?? '').slice(0, MAX_NAME) || hostName(homeUrl);
    return buildRecipe({
      id: storeId, name, homeUrl, loginUrl, taughtAt: deps.now().toISOString(),
      currency, vatMode, search, draft, checks,
    });
  }

  async function onSave(): Promise<void> {
    await quietly(() => page.highlight(null));
    const recipe = recipeToSave();
    // Nothing to save, or a recipe the registry refused (neither can happen through the flow, the checks
    // refuse such a store first): at least let the caller clean up.
    if (!recipe || !deps.registry.upsert(recipe)) {
      deps.onDiscard(storeId, reteach !== null);
      return;
    }
    saved = true;
  }

  async function onDiscard(): Promise<void> {
    await stopWatching();
    await quietly(() => page.highlight(null));
    if (!saved) deps.onDiscard(storeId, reteach !== null);
  }

  // --- dispatch -----------------------------------------------------------------------------------------

  async function run(effect: TeachEffect): Promise<void> {
    switch (effect.do) {
      case 'load': return onLoad(effect.url);
      case 'watch-search': return onWatchSearch();
      case 'guess': return onGuess();
      case 'next-proposal': return onNextProposal(effect.target);
      case 'pick': return onPick(effect.target);
      case 'drop-availability': {
        if (draft) {
          const { availability: _a, ...fields } = draft.fields;
          draft = { ...draft, fields };
        }
        return;
      }
      case 'set-vat': vatMode = effect.mode; return;
      case 'set-currency': currency = effect.currency; currencyChosen = true; return;
      case 'search': return onSearch(effect.run, effect.query);
      case 'run-checks': return onRunChecks();
      case 'save': return onSave();
      case 'discard': return onDiscard();
      case 'save-diagnostics': deps.saveDiagnostics(); return;
    }
  }

  /** What to tell the flow when an effect failed unexpectedly, so the wizard is not left busy. */
  function fallback(effect: TeachEffect): TeachEvent | null {
    switch (effect.do) {
      case 'load': return { type: 'loaded', ok: false };
      case 'guess': case 'search': return { type: 'read', reading: null, problem: 'no-results' };
      case 'next-proposal': return { type: 'read', reading: null };
      case 'pick': return { type: 'pick-missed' };
      case 'run-checks': return { type: 'checked', notes: [], failed: true };
      default: return null;
    }
  }

  /** The user's answer to the login step: remember where they were, if the page moved during login. */
  async function rememberLoginPage(): Promise<void> {
    const shot = await snapshot();
    loginUrl = storePageOr(homeUrl, shot?.url, startUrl);
  }

  async function send(e: TeachEvent): Promise<void> {
    const before = state;
    const { state: next, effects } = teachReduce(state, e);
    state = next;
    if (next !== before) deps.onState(next);
    if (before.step === 'pick' && (next.step !== 'pick' || next.pickTarget !== before.pickTarget)) {
      // The wizard left this pick (availability said to be missing, cancelled, another target): a click on the
      // page must no longer count, and the page should take clicks as usual again.
      pickGen++;
      await quietly(() => page.stopPick());
    }
    if (before.step === 'login' && next.step === 'search') await rememberLoginPage();
    for (const effect of effects) {
      try {
        await run(effect);
      } catch {
        const answer = fallback(effect);
        if (answer && !finished()) await send(answer);
      }
    }
    // After the effects (the draft may have just lost its availability); a nested answer marks its own state.
    if (state === next) await mark(before, next);
  }

  /** Marks the first product on every way into confirm; the failure page shows nothing marked. */
  async function mark(before: TeachState, next: TeachState): Promise<void> {
    const d = draft;
    if (next.step === 'confirm' && d && (before.step !== 'confirm' || before.reading !== next.reading)) {
      await quietly(() => page.highlight(markOf(d)));
    } else if (next.step === 'failed' && before.step !== 'failed') {
      await quietly(() => page.highlight(null));
    }
  }

  // A reteach starts at login with the old name and the old login page; events wait until that is done.
  const ready: Promise<void> = reteach
    ? (async () => {
        await send({ type: 'name', text: reteach.name });
        await quietly(() => page.load(reteach.loginUrl));
      })().catch(() => {})
    : Promise.resolve();

  return {
    send: async (e) => {
      await ready;
      await send(e);
    },
  };
}

/** A pick the wizard no longer waits for. */
class StalePick extends Error {}

function hasCard(doc: Document, card: string): boolean {
  try {
    return doc.querySelector(card) !== null;
  } catch {
    return false;
  }
}
