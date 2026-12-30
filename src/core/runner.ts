import type { Product, StoreStatus } from '../shared/types';
import { translateQuery } from '../shared/partWords';
import { CHALLENGE_SELECTORS, type SearchStart, type StoreAdapter } from './adapter';
import { isStoreUrl } from './diagnostics';
import { movedMessage } from './navPolicy';

/** The page opened, but the field to search with is not on it. */
export class SearchFieldMissing extends Error {}

/** The page stands on another site the user let the store go to, a login service: nothing is done or read there. */
export class LoginElsewhere extends Error {
  constructor() {
    super('hurtownia prosi o zalogowanie');
  }
}
/** How long a page may stand there before the user has to log in; one with a login still valid goes back by itself. */
export const AWAY_MS = 3000;

/** What became of the request for the results, in a shop that sends one once its page has loaded (`resultsRequest`). */
export type ResultsRequest = 'none' | 'pending' | 'done' | 'failed';

/** One browser page working for one store. Implemented on Electron in main, faked in tests. */
export interface PageDriver {
  /** Rejects with SearchFieldMissing when the page opened without the field, and with LoginElsewhere when it stays there. */
  start(s: SearchStart): Promise<void>;
  /**
   * The first of `selectors` currently present on the page, or null. The answer may wait until the page has loaded; with
   * `atOnce` it is about what is there now. It may also never come: do not wait for it without a limit.
   */
  probe(selectors: string[], atOnce?: boolean): Promise<string | null>;
  /** Whether the document has finished loading, and answers. */
  loaded(): Promise<boolean>;
  /** The page as it is; waits, or not, as `probe` does. */
  snapshot(atOnce?: boolean): Promise<{ html: string; url: string }>;
  /** The host of another site the page wanted to go to and was not let through, or null. */
  refusedHost?(): string | null;
  /** For how many ms the page has stood, loaded, on another site the user let the store go to; null when it does not. */
  awayFor?(): number | null;
  /** Absent, or always 'none', for a shop whose results come with the page. */
  resultsRequest?(): ResultsRequest;
  dispose(): void;
}

export interface StoreOutcome {
  status: StoreStatus;
  products: Product[];
}

/**
 * Why a search ran out of time: what the user's "przekroczono czas" does not say. It goes to a file outside the profile, so
 * it holds neither the phrase nor an address.
 */
export interface TimeoutReport {
  storeId: string;
  /** 'start': the page never opened. 'waiting': it opened, kept loading and showed neither results nor "no results". */
  stage: 'start' | 'waiting';
  timeoutMs: number;
  /** Whether the page was the store's and how much of it there was; absent when it could not be read. */
  onStore?: boolean;
  htmlLength?: number;
}

/** How long a page gets to answer once its time is up; a hung page must not hold back the status. */
const LAST_ANSWER_MS = 1000;
/** How long a page that has shown something gets to be read, also when its time runs out meanwhile. */
const READ_MS = 5000;

export interface RunOptions {
  timeoutMs: number;
  signal: AbortSignal;
  pollMs?: number;
  /** Pause between the first card appearing and reading the page, for shops that fill cards in late. */
  settleMs?: number;
  parse: (html: string, url: string) => Document;
  /** False: every store gets the query exactly as typed. Default: in the store's own language. */
  translate?: boolean;
  /** Told about every search that ends as a timeout (for the diagnostics log). */
  onTimeout?: (r: TimeoutReport) => void;
}

const UNRECOGNIZED_MESSAGE = 'nie rozpoznano strony';
const UNRECOGNIZED: StoreStatus = { kind: 'error', message: UNRECOGNIZED_MESSAGE };

/** The request for the results failed: what the page shows then says nothing about what the shop has. */
const NO_ANSWER: StoreStatus = { kind: 'error', message: 'hurtownia nie odpowiedziała' };

/** What a store says when its saved search could not be kept and has to be taught again. */
export const RETEACH_MESSAGE = 'naucz tę hurtownię od nowa';

/** Whether the store's last search says its reading no longer fits the page (for a user's store: teach it again). */
export function readingInDoubt(s: StoreStatus | undefined): boolean {
  return (s?.kind === 'error' && (s.message === UNRECOGNIZED_MESSAGE || s.message === RETEACH_MESSAGE)) || (s?.kind === 'ok' && s.priceDoubt === true);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });
}

const LATE: unique symbol = Symbol('late');

/** `answer`, or LATE when it takes longer than `ms` or the search is cancelled: the answer of a page may never come. */
function inTime<T>(answer: Promise<T>, ms: number, signal: AbortSignal): Promise<T | typeof LATE> {
  return new Promise((resolve, reject) => {
    /** Tidies up too: after an answer the rest of it changes nothing. */
    const late = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', late);
      resolve(LATE);
    };
    const timer = setTimeout(late, Math.max(0, ms));
    signal.addEventListener('abort', late);
    answer.then(resolve, reject).finally(late);
    if (signal.aborted) late();
  });
}

/**
 * Runs one search on one store and says how it ended. Returns null when cancelled.
 * The driver is disposed on every path except a bot check, where the page must
 * stay alive so the user can open it and solve the check themselves.
 */
export async function runStoreSearch(
  a: StoreAdapter,
  query: string,
  d: PageDriver,
  o: RunOptions,
): Promise<StoreOutcome | null> {
  if (a.needsReteach) {
    d.dispose();
    return o.signal.aborted ? null : { status: { kind: 'error', message: RETEACH_MESSAGE }, products: [] };
  }
  const pollMs = o.pollMs ?? 250;
  const challenges = [...CHALLENGE_SELECTORS, ...(a.selectors.challenge ? [a.selectors.challenge] : [])];
  const watched = [
    ...challenges,
    ...(a.selectors.loginPage ? [a.selectors.loginPage] : []),
    a.selectors.results,
    ...(a.selectors.empty ? [a.selectors.empty] : []),
  ];
  let keepPage = false;
  let loadedSince: number | undefined;
  // The store gets the query in its own language; when that differs from what the user typed, say so.
  const sent = o.translate === false ? query : translateQuery(query, a.queryLang ?? 'both');
  const end = (status: StoreStatus, products: Product[] = []): StoreOutcome => {
    if (sent !== query && (status.kind === 'ok' || status.kind === 'empty')) status = { ...status, sent };
    return { status, products };
  };

  const search = a.startSearch(sent);
  const timedOut = async (stage: TimeoutReport['stage']): Promise<StoreOutcome | null> => {
    if (o.onTimeout) {
      const report: TimeoutReport = { storeId: a.id, stage, timeoutMs: o.timeoutMs };
      if (stage === 'waiting') {
        const page = await inTime(d.snapshot(true), LAST_ANSWER_MS, o.signal).catch((): typeof LATE => LATE);
        if (o.signal.aborted) return null;
        if (page !== LATE) {
          report.onStore = isStoreUrl(a.homeUrl, page.url);
          report.htmlLength = page.html.length;
        }
      }
      try {
        o.onTimeout(report);
      } catch {
        // A log that cannot be written must not change what the user sees.
      }
    }
    return end({ kind: 'timeout' });
  };

  try {
    // The time limit covers everything the user waits for, page load included.
    const deadline = Date.now() + o.timeoutMs;
    const starting = d.start(search).then(() => true);
    starting.catch(() => undefined); // reported below unless the deadline wins the race
    const started = await Promise.race([starting, sleep(o.timeoutMs, o.signal).then(() => false)]);
    if (o.signal.aborted) return null;
    if (!started) return await timedOut('start');

    /** Set once the time is up: from then on the page is taken as it is, still loading or not. */
    let atOnce = false;
    const ask = (selectors: string[], until: number): Promise<string | null | typeof LATE> =>
      inTime(d.probe(selectors, atOnce), until - Date.now(), o.signal);
    const read = async (): Promise<{ html: string; url: string } | typeof LATE> => {
      if (!atOnce) {
        const page = await inTime(d.snapshot(), Math.max(deadline - Date.now(), READ_MS), o.signal);
        if (page !== LATE || o.signal.aborted) return page;
      }
      return inTime(d.snapshot(true), LAST_ANSWER_MS, o.signal).catch((): typeof LATE => LATE);
    };

    while (true) {
      if (o.signal.aborted) return null;
      let hit = await ask(watched, deadline);
      if (o.signal.aborted) return null;
      if (hit === LATE || (hit === null && Date.now() >= deadline)) {
        // Results may be there although one slow picture keeps the page loading, and its answers with it.
        atOnce = true;
        hit = await ask(watched, Date.now() + LAST_ANSWER_MS);
        if (o.signal.aborted) return null;
      }

      const request = d.resultsRequest?.() ?? 'none';
      if (hit === a.selectors.empty && request === 'failed') return end(NO_ANSWER);
      // The page cannot know yet that there is nothing.
      if (hit === a.selectors.empty && request === 'pending') hit = null;

      if (hit !== null && hit !== LATE) {
        if (challenges.includes(hit)) {
          keepPage = true;
          return end({ kind: 'challenge' });
        }
        if (hit === a.selectors.loginPage) return end({ kind: 'login' });
        // A login-only store may show a guest an empty catalogue, so its "no results" is trusted
        // only from a logged-in session.
        if (hit === a.selectors.empty && !a.requiresLogin) return end({ kind: 'empty' });

        if (hit === a.selectors.results) {
          await sleep(o.settleMs ?? 600, o.signal);
          if (o.signal.aborted) return null;
        }
        let page = await read();
        if (o.signal.aborted) return null;
        if (page === LATE) return await timedOut('waiting');
        let doc = o.parse(page.html, page.url);
        // A store with loginCheck set has no marker to look for: it is never treated as a guest.
        const checksLogin = a.loginCheck === undefined;
        let guest = checksLogin && doc.querySelector(a.selectors.loggedIn) === null;
        if (guest && a.loggedInWaitMs) {
          const until = Math.min(Date.now() + a.loggedInWaitMs, deadline);
          while (Date.now() < until && (await ask([a.selectors.loggedIn], until)) === null) {
            if (o.signal.aborted) return null;
            await sleep(pollMs, o.signal);
          }
          if (o.signal.aborted) return null;
          page = await read();
          if (o.signal.aborted) return null;
          if (page === LATE) return await timedOut('waiting');
          doc = o.parse(page.html, page.url);
          guest = doc.querySelector(a.selectors.loggedIn) === null;
        }
        if (a.requiresLogin && guest) return end({ kind: 'login' });
        if (hit === a.selectors.empty) return end({ kind: 'empty' });
        // Some shops render every card twice (e.g. a list and a grid layout); a product is one address.
        const seen = new Set<string>();
        const products = a.extract(doc, page.url).filter((p) => !seen.has(p.url) && seen.add(p.url));
        if (products.length === 0) return end(UNRECOGNIZED);
        const status: StoreStatus = { kind: 'ok', count: products.length, guest };
        if (a.loginCheck === 'unknown') status.login = 'unchecked';
        if (a.expectedPriceRate !== undefined) {
          const rate = products.filter((p) => p.price.amount !== null).length / products.length;
          if (rate < a.expectedPriceRate / 2) status.priceDoubt = true;
        }
        return end(status, products);
      }

      // The page stands still with nothing on it because the store sends its visitors elsewhere.
      const movedTo = d.refusedHost?.() ?? null;
      if (movedTo !== null && (Date.now() >= deadline || (await d.loaded()))) return end({ kind: 'error', message: movedMessage(movedTo) });

      const away = d.awayFor?.() ?? null;
      if (away !== null && (away >= AWAY_MS || Date.now() >= deadline)) return end({ kind: 'login' });

      if (away === null && hit !== LATE && a.emptyUnsureAfterMs !== undefined && (await d.loaded())) {
        loadedSince ??= Date.now();
        if (Date.now() - loadedSince >= a.emptyUnsureAfterMs) {
          if (o.signal.aborted) return null;
          const needsMarker = a.requiresLogin && a.loginCheck === undefined;
          const marker = needsMarker ? await ask([a.selectors.loggedIn], Math.max(deadline, Date.now() + LAST_ANSWER_MS)) : a.selectors.loggedIn;
          if (o.signal.aborted) return null;
          // A page that has not answered is not known to be a guest's, nor to be one we do not recognise.
          if (marker === LATE) hit = LATE;
          if (marker !== null && marker !== LATE) return end({ kind: 'empty', unsure: true });
          if (marker === null && (await d.loaded())) return end({ kind: 'login' });
        }
      } else {
        loadedSince = undefined;
      }

      if (Date.now() >= deadline) {
        if (request === 'failed') return end(NO_ANSWER);
        if (request === 'pending') return await timedOut('waiting');
        return hit !== LATE && (await d.loaded()) ? end(UNRECOGNIZED) : await timedOut('waiting');
      }
      await sleep(pollMs, o.signal);
    }
  } catch (e) {
    if (o.signal.aborted) return null;
    if (e instanceof LoginElsewhere) return end({ kind: 'login' });
    return end({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
  } finally {
    if (!keepPage) d.dispose();
  }
}

const sentSuffix = (sent: string | undefined): string => (sent === undefined ? '' : ` · szukano: „${sent}”`);

export function statusLabel(s: StoreStatus, o: { supported?: boolean } = {}): string {
  const doubt = o.supported ? ' · odczyt niepewny — hurtownia zmieniła stronę' : ' · odczyt cen niepewny — naucz od nowa';
  switch (s.kind) {
    case 'queued':
      return 'w kolejce';
    case 'searching':
      return 'szuka…';
    case 'ok':
      return (
        `✓ ${s.count}${s.guest ? ' · ceny bez logowania' : ''}` +
        (s.login === 'unchecked' ? ' · logowanie niesprawdzane' : '') +
        (s.priceDoubt ? doubt : '') +
        sentSuffix(s.sent)
      );
    case 'empty':
      return (s.unsure ? 'nic nie znaleziono albo strona się zmieniła' : 'brak wyników') + sentSuffix(s.sent);
    case 'login':
      return 'zaloguj';
    case 'challenge':
      return 'wymaga weryfikacji';
    case 'error':
      return `błąd: ${s.message}`;
    case 'timeout':
      return 'przekroczono czas';
  }
}
