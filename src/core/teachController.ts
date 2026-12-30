// Drives the store-teaching wizard: feeds events to the pure reducer (teachFlow) and runs its effects against
// an abstract store page, answering with events. Holds the recipe draft, the proposal lists and both trial pages.
// The phrase given in step 3 lives only in the panel and in memory here: it is typed into the store's search field
// and looked for in the result address, never saved.
import { CHALLENGE_SELECTORS, type SearchStart } from './adapter';
import { type CardGuess, badgeFromPick, cardFromPicks, fieldFromPick, guessCards } from './guess';
import { type CardRun, adapterFromRecipe } from './recipeAdapter';
import { type StoreRegistry, recipeIdForHost, sanitizeRecipes } from './recipeStore';
import { SearchFieldMissing } from './runner';
import { cleanPageUrl } from './storeUrl';
import {
  NONSENSE_QUERY,
  type RunProblem,
  checkRun,
  findEmptySelector,
  findLoggedInSelector,
  formSearch,
  holdsPhrase,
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
} from './teachDraft';
import { type FixTarget, type SearchPart, type TeachEffect, type TeachEvent, type TeachState, initialTeachState, normalizeAddress, takenMessage, teachReduce } from './teachFlow';
import { labelledVat, parsePrice } from '../shared/price';
import type { RecipeFields, RecipeLogin, RecipeSearch, StoreRecipe } from '../shared/recipe';
import type { Currency, VatMode } from '../shared/types';

export interface TeachPage {
  /**
   * `url`: the address the page ended up on, after any redirect. `movedTo`: the https start page of another site the
   * page wanted to go to; it was not let through. `refused`: why the program did not open the address, for the user.
   */
  load(url: string): Promise<{ ok: boolean; title: string; url?: string; movedTo?: string; refused?: string }>;
  /** The page as HTML, without what was typed or chosen in it. Rejects when it cannot be read in time. */
  snapshot(): Promise<{ html: string; url: string }>;
  /** Where the page is and how many password fields it has, those inside <noscript> left out; nothing else of it is taken. */
  look(): Promise<{ url: string; passwordFields: number }>;
  /** The full address of the last page of the store that had a password field; null when there was none. */
  loginPage(): string | null;
  /** The search field or its button that the last `pick` clicked, and the page it is on; null when it is neither. */
  pointed(part: SearchPart): Promise<{ selector: string; pageUrl: string } | null>;
  /**
   * Sends the first search and waits for the page it leads to: from the page shown when that is the one of `start` and
   * the field is there, otherwise as an ordinary search is sent. Rejects with SearchFieldMissing when the page opened
   * without the field, and with another error when the store was left, did not open or took too long.
   */
  begin(start: SearchStart): Promise<void>;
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
   * Outside the store it waits; `onAway` then gets the host of the page shown, and null once that is over.
   */
  pick(onAway?: (host: string | null) => void): Promise<boolean | 'superseded'>;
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
  registry: Pick<StoreRegistry, 'hasHost' | 'takenBy' | 'upsert'>;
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
  let loginUrl = reteach?.loginUrl ?? '';
  /** `loginUrl` is a page where the user could log in, seen in this wizard. It may be the home page. */
  let loginPageKnown = false;
  let saved = false;

  /** The search field the user pointed at, with its button once that was needed. */
  let field: Parameters<typeof formSearch>[0] | null = null;
  /** Password fields on the page before the first search was sent. */
  let passwordsBefore = 0;
  /** Every phrase searched for so far. */
  const searched = new Set<string>();
  const holdsSearched = (url: string): boolean => [...searched].some((phrase) => holdsPhrase(url, phrase));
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

  async function answerRead(d: Draft | null, run: CardRun | null, problem?: RunProblem | 'no-results' | 'login'): Promise<void> {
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
    searched.add(query);
    const probe = buildRecipe({
      id: storeId ?? 'teach', name: 'teach', homeUrl, loginUrl, taughtAt: '', currency, vatMode, search, draft,
      checks: { empty: { unsure: true }, login: { mode: 'unknown' }, priceRate: 0 },
    });
    return adapterFromRecipe(probe).startSearch(query);
  }

  // --- effects -------------------------------------------------------------------------------------------

  /** Loads `url`; the page title and the https start page of where the store ended up or wants to go, why not, or null. */
  async function loadHome(url: string): Promise<{ home: string; title: string; moved: boolean } | { refused: string } | null> {
    try {
      const r = await page.load(url);
      if (r.refused !== undefined) return { refused: r.refused };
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
      const taken = deps.registry.takenBy(url);
      if (taken !== undefined) return send({ type: 'loaded', ok: false, refused: takenMessage(taken) });
      const loaded = await loadHome(url);
      if (finished()) return; // cancelled meanwhile: nothing may be opened any more
      if (!loaded) break;
      if ('refused' in loaded) return send({ type: 'loaded', ok: false, refused: loaded.refused });
      if (loaded.moved) {
        // The store lives at another address (sklep.pl → sklep.com.pl): its cards link there, so learn it there.
        // Opened again at that address, so the page (and the user's login) belongs to that store.
        url = loaded.home;
        continue;
      }
      const { home, title } = loaded;
      homeUrl = home;
      storeId = recipeIdForHost(home);
      loginUrl = home;
      return send({ type: 'loaded', ok: true, name: (title || hostName(home)).slice(0, MAX_NAME), host: new URL(home).host });
    }
    await send({ type: 'loaded', ok: false });
  }

  /** One click for the field or the button; once it is known, the search is sent with it. */
  async function onPointSearch(part: SearchPart): Promise<void> {
    const gen = ++pickGen;
    let at: Awaited<ReturnType<TeachPage['pointed']>>;
    try {
      at = (await clicked(gen, part)) ? await page.pointed(part).catch(() => null) : null;
    } catch (e) {
      if (e instanceof StalePick) return;
      throw e;
    }
    const before = at && part === 'field' ? await page.look().catch(() => null) : null;
    if (!stillPicking(gen, part)) return;
    if (at && before) {
      field = { pageUrl: at.pageUrl, inputSelector: at.selector };
      passwordsBefore = before.passwordFields;
    } else if (at && field && part === 'button') {
      field = { ...field, submitSelector: at.selector };
    } else {
      return send({ type: 'search-pointed', ok: false });
    }
    let missing: Trial | null = null;
    const query = state.firstPhrase ?? '';
    searched.add(query);
    try {
      await page.begin({ ...formSearch(field), query });
    } catch (e) {
      // Only a page of the store without the field is looked at: the store may ask to log in there.
      if (e instanceof SearchFieldMissing) missing = await snapshot();
      if (stillPicking(gen, part)) await answerRead(null, null, missing && asksToLogIn(missing) ? 'login' : 'no-results');
      return;
    }
    if (stillPicking(gen, part)) await send({ type: 'search-pointed', ok: true });
  }

  async function onGuess(): Promise<void> {
    const query = state.firstPhrase ?? '';
    const shot = await snapshot();
    if (!field || !shot) return answerRead(null, null, 'no-results');
    search = searchFromObservation({ ...field, query, resultUrl: shot.url });
    // The rest of the address may hold a phrase too, the same one again or an earlier one.
    if (search.kind === 'url' && holdsSearched(search.template.replace('{query}', ''))) search = formSearch(field);
    // The field may have been pointed at on a page of earlier results, and that address holds a phrase.
    if (search.kind === 'form' && holdsSearched(search.url)) search = { ...search, url: homeUrl };
    newTrial(1, shot);
    guesses = guessCards(shot.doc, shot.url, query, { preferVat: deps.preferVat });
    const tried = guesses.map((g) => {
      const d = draftFromGuess(g);
      const run = read(d, shot);
      return { d, run, problem: checkRun(run, minCards(1)) };
    });
    const passing = tried.find((x) => x.problem === null);
    if (!passing && asksToLogIn(shot)) {
      draft = null;
      return answerRead(null, null, 'login');
    }
    if (!passing && tooFew(shot, query)) {
      draft = null;
      return answerRead(null, null, 'too-few');
    }
    const best = passing ?? tried[0];
    draft = best?.d ?? null;
    await answerRead(best?.d ?? null, best?.run ?? null, best?.problem ?? undefined);
  }

  /** More password fields than before the search, and no product with a price: the store wants a login first. */
  function asksToLogIn(t: Trial): boolean {
    if (passwordFields(t.doc) <= passwordsBefore) return false;
    // The menus of a login page may look like lists too, and its empty cart like a price.
    const lists = guessCards(t.doc, t.url, state.firstPhrase ?? '', { preferVat: deps.preferVat, minCards: 1 });
    return !lists.some((g) => read(draftFromGuess(g), t).products.some((p) => (p.price.amount ?? 0) > 0));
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
  function stillPicking(gen: number, target: FixTarget | SearchPart): boolean {
    return gen === pickGen && waitsFor(state) === target;
  }

  /**
   * Waits for one click on the page; false for a miss. Throws StalePick once the wizard no longer waits for this pick
   * (the user moved on, a newer pick started, the wizard ended): its answer, even a late click, is dropped.
   * A pick the page dropped on its own (page replaced) is started again: no click happened, so no miss.
   */
  async function clicked(gen: number, target: FixTarget | SearchPart): Promise<boolean> {
    const onAway = (host: string | null): void => {
      if (stillPicking(gen, target)) void quietly(() => send({ type: 'away', host }));
    };
    for (let restarts = 0; ; restarts++) {
      let answer: boolean | 'superseded';
      try {
        answer = await page.pick(onAway);
      } catch {
        answer = 'superseded';
      }
      if (!stillPicking(gen, target)) throw new StalePick();
      if (answer === 'superseded' && restarts < MAX_PICK_RESTARTS) continue;
      return answer === true;
    }
  }

  /** The page with what the user clicked on it, or null for a miss; throws StalePick as `clicked` does. */
  async function pickOnce(gen: number, target: FixTarget): Promise<{ trial: Trial; picked: Element[] } | null> {
    if (!(await clicked(gen, target))) return null;
    const shot = await snapshot();
    if (!stillPicking(gen, target)) throw new StalePick();
    if (!shot) return null;
    return { trial: shot, picked: [...shot.doc.querySelectorAll('[data-wc-pick="1"]')] };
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
    const phrase = run === 1 ? state.firstPhrase : state.phrase;
    const same = guessCards(doc, url, phrase ?? '', { preferVat: deps.preferVat, minCards: 1 }).find((g) => sameElements(doc, g.card, card));
    const base: Draft = same ? draftFromGuess(same) : { card, fields: { title, url: urlField, price: draft?.fields.price ?? NO_PRICE }, priceVat: draft?.priceVat ?? null };
    if (same) guesses = [...guesses.filter((g) => g.card !== same.card), { ...same, card }];
    return {
      draft: { ...base, card, fields: { ...base.fields, title, url: { selector: urlField.selector, attr: 'href' } } },
      trial: two.trial,
    };
  }

  async function onSearch(run: 1 | 2, query: string | undefined): Promise<void> {
    const start = startFor(query ?? state.firstPhrase ?? '');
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
    const start = startFor(state.firstPhrase ?? '');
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
    const recipe = recipeToSave();
    // Nothing is waited for before the save: the user cannot give up in the middle of it.
    let outcome: 'ok' | 'refused' | 'error';
    try {
      // Nothing to save, or a recipe the registry refused: neither can happen through the flow, the checks refuse
      // such a store first.
      outcome = recipe && deps.registry.upsert(recipe) ? 'ok' : 'refused';
    } catch {
      outcome = 'error';
    }
    saved = outcome === 'ok';
    if (saved) await quietly(() => page.highlight(null));
    await send({ type: 'saved', outcome });
  }

  async function onDiscard(): Promise<void> {
    await quietly(() => page.highlight(null));
    if (!saved) deps.onDiscard(storeId, reteach !== null);
  }

  // --- dispatch -----------------------------------------------------------------------------------------

  async function run(effect: TeachEffect): Promise<void> {
    switch (effect.do) {
      case 'load': return onLoad(effect.url);
      case 'point-search': return onPointSearch(effect.part);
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
      case 'point-search': case 'guess': case 'search': return { type: 'read', reading: null, problem: 'no-results' };
      case 'next-proposal': return { type: 'read', reading: null };
      case 'pick': return { type: 'pick-missed' };
      case 'run-checks': return { type: 'checked', notes: [], failed: true };
      default: return null;
    }
  }

  /** After the login step: the page where the user could type a password. Where the login led may hold a code. */
  function rememberLoginPage(): void {
    if (state.loginAnswer !== 'logged-in') {
      loginUrl = homeUrl;
      loginPageKnown = false;
      return;
    }
    // Asked to log in again: a login page known already stays, and an address with a phrase in it is never taken.
    if (loginPageKnown) return;
    const seen = page.loginPage();
    loginPageKnown = seen !== null && !holdsSearched(seen);
    loginUrl = cleanPageUrl(homeUrl, loginPageKnown && seen !== null ? seen : homeUrl);
  }

  async function send(e: TeachEvent): Promise<void> {
    const before = state;
    const { state: next, effects } = teachReduce(state, e);
    state = next;
    if (next !== before) deps.onState(next);
    if (waitsFor(before) !== undefined && waitsFor(next) !== waitsFor(before)) {
      // The wizard left this pick (availability said to be missing, cancelled, another target): a click on the
      // page must no longer count, and the page should take clicks as usual again.
      pickGen++;
      await quietly(() => page.stopPick());
    }
    if (before.step === 'login' && next.step === 'search') rememberLoginPage();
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

/** What the wizard waits for the user to click in the page. */
function waitsFor(s: TeachState): FixTarget | SearchPart | undefined {
  return s.step === 'pick' ? s.pickTarget : s.step === 'point-search' ? s.searchPart : undefined;
}

/** As TeachPage.look counts them: read without scripts, a page also has what its <noscript> holds. */
const passwordFields = (doc: Document): number => doc.querySelectorAll('input[type="password" i]:not(noscript *)').length;

function hasCard(doc: Document, card: string): boolean {
  try {
    return doc.querySelector(card) !== null;
  } catch {
    return false;
  }
}
