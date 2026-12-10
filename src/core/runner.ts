import type { Product, StoreStatus } from '../shared/types';
import { translateQuery } from '../shared/partWords';
import { CHALLENGE_SELECTORS, type SearchStart, type StoreAdapter } from './adapter';

/** One browser page working for one store. Implemented on Electron in main, faked in tests. */
export interface PageDriver {
  start(s: SearchStart): Promise<void>;
  /** The first of `selectors` currently present on the page, or null. */
  probe(selectors: string[]): Promise<string | null>;
  /** Whether the document has finished loading. */
  loaded(): Promise<boolean>;
  snapshot(): Promise<{ html: string; url: string }>;
  dispose(): void;
}

export interface StoreOutcome {
  status: StoreStatus;
  products: Product[];
}

export interface RunOptions {
  timeoutMs: number;
  signal: AbortSignal;
  pollMs?: number;
  /** Pause between the first card appearing and reading the page, for shops that fill cards in late. */
  settleMs?: number;
  parse: (html: string, url: string) => Document;
}

const UNRECOGNIZED_MESSAGE = 'nie rozpoznano strony';
const UNRECOGNIZED: StoreStatus = { kind: 'error', message: UNRECOGNIZED_MESSAGE };

/** Whether the store's last search says its reading no longer fits the page (for a user's store: teach it again). */
export function readingInDoubt(s: StoreStatus | undefined): boolean {
  return (s?.kind === 'error' && s.message === UNRECOGNIZED_MESSAGE) || (s?.kind === 'ok' && s.priceDoubt === true);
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
  const sent = translateQuery(query, a.queryLang ?? 'both');
  const end = (status: StoreStatus, products: Product[] = []): StoreOutcome => {
    if (sent !== query && (status.kind === 'ok' || status.kind === 'empty')) status = { ...status, sent };
    return { status, products };
  };

  try {
    // The time limit covers everything the user waits for, page load included.
    const deadline = Date.now() + o.timeoutMs;
    const starting = d.start(a.startSearch(sent)).then(() => true);
    starting.catch(() => undefined); // reported below unless the deadline wins the race
    const started = await Promise.race([starting, sleep(o.timeoutMs, o.signal).then(() => false)]);
    if (o.signal.aborted) return null;
    if (!started) return end({ kind: 'timeout' });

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
        return end((await d.loaded()) ? UNRECOGNIZED : { kind: 'timeout' });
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
    case 'disabled':
      return 'wyłączona';
  }
}
