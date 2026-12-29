import type { Product, StoreStatus } from '../shared/types';
import { translateQuery } from '../shared/partWords';
import { CHALLENGE_SELECTORS, type SearchStart, type StoreAdapter } from './adapter';
import { isStoreUrl } from './diagnostics';
import { movedMessage } from './navPolicy';

/** The page opened, but the field to search with is not on it. */
export class SearchFieldMissing extends Error {}

/** One browser page working for one store. Implemented on Electron in main, faked in tests. */
export interface PageDriver {
  /** Rejects with SearchFieldMissing when the page opened without the field. */
  start(s: SearchStart): Promise<void>;
  /** The first of `selectors` currently present on the page, or null. */
  probe(selectors: string[]): Promise<string | null>;
  /** Whether the document has finished loading. */
  loaded(): Promise<boolean>;
  snapshot(): Promise<{ html: string; url: string }>;
  /** The host of another site the page wanted to go to and was not let through, or null. */
  refusedHost?(): string | null;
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

/** How long a timed-out page gets to say what it holds; a hung page must not hold back the status. */
const REPORT_READ_MS = 1000;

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
        const reading = d.snapshot().catch(() => null);
        const page = await Promise.race([reading, sleep(REPORT_READ_MS, o.signal).then(() => null)]);
        if (o.signal.aborted) return null;
        if (page) {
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

    while (true) {
      if (o.signal.aborted) return null;
      const hit = await d.probe(watched);
      if (o.signal.aborted) return null;

      if (hit !== null) {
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
        let { html, url } = await d.snapshot();
        let doc = o.parse(html, url);
        // A store with loginCheck set has no marker to look for: it is never treated as a guest.
        const checksLogin = a.loginCheck === undefined;
        let guest = checksLogin && doc.querySelector(a.selectors.loggedIn) === null;
        if (guest && a.loggedInWaitMs) {
          const until = Math.min(Date.now() + a.loggedInWaitMs, deadline);
          while (Date.now() < until && (await d.probe([a.selectors.loggedIn])) === null) {
            if (o.signal.aborted) return null;
            await sleep(pollMs, o.signal);
          }
          if (o.signal.aborted) return null;
          ({ html, url } = await d.snapshot());
          doc = o.parse(html, url);
          guest = doc.querySelector(a.selectors.loggedIn) === null;
        }
        if (a.requiresLogin && guest) return end({ kind: 'login' });
        if (hit === a.selectors.empty) return end({ kind: 'empty' });
        // Some shops render every card twice (e.g. a list and a grid layout); a product is one address.
        const seen = new Set<string>();
        const products = a.extract(doc, url).filter((p) => !seen.has(p.url) && seen.add(p.url));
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

      if (a.emptyUnsureAfterMs !== undefined && (await d.loaded())) {
        loadedSince ??= Date.now();
        if (Date.now() - loadedSince >= a.emptyUnsureAfterMs) {
          if (o.signal.aborted) return null;
          const needsMarker = a.requiresLogin && a.loginCheck === undefined;
          if (needsMarker && (await d.probe([a.selectors.loggedIn])) === null) return end({ kind: 'login' });
          if (o.signal.aborted) return null;
          return end({ kind: 'empty', unsure: true });
        }
      } else {
        loadedSince = undefined;
      }

      if (Date.now() >= deadline) {
        return (await d.loaded()) ? end(UNRECOGNIZED) : await timedOut('waiting');
      }
      await sleep(pollMs, o.signal);
    }
  } catch (e) {
    if (o.signal.aborted) return null;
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
