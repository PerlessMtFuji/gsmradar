import { BrowserWindow, session, WebContentsView } from 'electron';
import { JSDOM, VirtualConsole } from 'jsdom';
import type { SearchStart } from '../core/adapter';
import { describeLoadError } from '../core/loadError';
import { acceptLanguage, storeIdOfPartition, storePartition } from '../core/pageLang';
import { decideNavigation } from '../core/navPolicy';
import { AWAY_MS, LoginElsewhere, type PageDriver, type ResultsRequest, SearchFieldMissing } from '../core/runner';
import type { PageLang } from '../shared/types';
import { type GuardedStore, guardStoreWindow, type NavGuard, RefusedError } from './navGuard';

export { storePartition };

const preparedPartitions = new Set<string>();

let pageLangOf: (storeId: string) => PageLang | undefined = () => undefined;

/** Tells the sessions which language each store's pages are asked for. Call before any store session is prepared. */
export function setPageLangResolver(resolve: (storeId: string) => PageLang | undefined): void {
  pageLangOf = resolve;
}

/** Stores see a plain Chromium user agent; some reject browsers they do not know. */
export function prepareStoreSession(storeId: string): Electron.Session {
  return prepareSession(storePartition(storeId));
}

/** The same preparation for any partition (the wizard's temporary guest pages use in-memory ones). */
export function prepareSession(partition: string): Electron.Session {
  // What a logged-in user sees (prices, the account) would lie in the cache on the disk as plain text. Only the first call for
  // a partition decides about it, so every session is made here. One kept in memory has its cache there too.
  const ses = session.fromPartition(partition, { cache: !partition.startsWith('persist:') });
  if (!preparedPartitions.has(partition)) {
    // The language is the store's own and fixed, never the system's; a session that is no store's asks for Polish.
    const storeId = storeIdOfPartition(partition);
    const lang = storeId === null ? undefined : pageLangOf(storeId);
    ses.setUserAgent(ses.getUserAgent().replace(/\s(Electron|gsmradar)\/\S+/gi, ''), acceptLanguage(lang));
    // Shop pages get no camera, microphone, location, notifications or anything else that asks.
    ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
    // A page nobody can see has no business saving files; visible store windows ask where to save.
    ses.on('will-download', (event, _item, wc) => {
      const owner = wc ? BrowserWindow.fromWebContents(wc) : null;
      if (!owner || !owner.isVisible()) event.preventDefault();
    });
    preparedPartitions.add(partition);
  }
  return ses;
}

const COOKIE_TOOLS_WAIT_MS = 10_000;

/**
 * Runs `work` with DevTools commands sent to an empty page of the store's session, then writes the cookies to the
 * disk. A view and not a window: closing the last window would end the program.
 */
export async function withCookieTools(storeId: string, work: (send: (method: string, params?: object) => Promise<unknown>) => Promise<void>): Promise<void> {
  prepareStoreSession(storeId);
  const view = new WebContentsView({ webPreferences: { partition: storePartition(storeId), sandbox: true } });
  const wc = view.webContents;
  let timer: NodeJS.Timeout | undefined;
  const run = async (): Promise<void> => {
    await wc.loadURL('about:blank');
    wc.debugger.attach();
    await work((method, params) => wc.debugger.sendCommand(method, params));
    await wc.session.cookies.flushStore();
  };
  try {
    // The program waits for this before it shows its window.
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('przekroczono czas')), COOKIE_TOOLS_WAIT_MS);
    });
    await Promise.race([run(), late]);
  } finally {
    clearTimeout(timer);
    // Through the view, so that something refers to it until here: a view thrown away takes its page with it.
    if (!wc.isDestroyed()) view.webContents.close();
  }
}

export function parseHtml(html: string, url: string): Document {
  // A console nobody listens to: jsdom would write what it cannot read in the page on ours, with the page's address.
  return new JSDOM(html, { url, virtualConsole: new VirtualConsole() }).window.document;
}

const isAbortedNavigation = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && (e as { code?: string }).code === 'ERR_ABORTED';

/** Fills a search box and submits it, the way a person would. Runs inside the store page. */
function submitSearch(inputSelector: string, submitSelector: string | null, query: string): boolean {
  const input = document.querySelector<HTMLInputElement>(inputSelector);
  if (!input) return false;
  input.focus();
  // Frameworks that own the input (React, Vue) only notice a change made through the native setter.
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (setValue) setValue.call(input, query);
  else input.value = query;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  const button = submitSelector ? document.querySelector<HTMLElement>(submitSelector) : null;
  if (button) {
    button.click();
  } else if (input.form) {
    input.form.requestSubmit();
  } else {
    for (const type of ['keydown', 'keypress', 'keyup']) {
      input.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
    }
  }
  return true;
}

/** The script that sends the search `s` from the page shown now; it answers whether the field was there. */
export function sendSearchScript(s: Extract<SearchStart, { kind: 'form' }>): string {
  const args = [s.inputSelector, s.submitSelector ?? null, s.query].map((a) => JSON.stringify(a)).join(',');
  return `(${submitSearch.toString()})(${args})`;
}

/** How long a loaded page may take to answer one question; now and then the answer is lost and never comes. */
const ANSWER_MS = 3000;
const ANSWER_POLL_MS = 250;

function firstPresent(selectors: string[]): string | null {
  return selectors.find((s) => document.querySelector(s) !== null) ?? null;
}

/**
 * Follows the last request the page `wc` sent to an address fitting `pattern`. A session has room for one listener of a
 * kind, so the newest page of a store takes the place of the one before it, whose search is over.
 */
export function watchRequest(wc: Electron.WebContents, pattern: string): () => ResultsRequest {
  let state: ResultsRequest = 'none';
  let last: number | undefined;
  const page = wc.id;
  const filter = { urls: [pattern] };
  const { webRequest } = wc.session;
  const ended = (d: { id: number; webContentsId?: number }, how: ResultsRequest): void => {
    if (d.webContentsId === page && d.id === last) state = how;
  };
  webRequest.onBeforeRequest(filter, (d, callback) => {
    if (d.webContentsId === page) {
      last = d.id;
      state = 'pending';
    }
    callback({});
  });
  webRequest.onCompleted(filter, (d) => ended(d, d.statusCode < 400 ? 'done' : 'failed'));
  webRequest.onErrorOccurred(filter, (d) => ended(d, 'failed'));
  return () => state;
}

type Execute = (code: string, userGesture?: boolean, atOnce?: boolean) => Promise<unknown>;

const NO_CONSENT: ReadonlySet<string> = new Set();
const LOADING_POLL_MS = 50;

/**
 * Runs scripts in pages of the store only. A site the user let the store go to, to log in, is not one: what is searched for
 * is not typed there, nor is the page read. Electron holds a script back while a page loads and then runs it in whatever
 * has arrived, so the wait happens here, before the address is checked.
 */
export function scriptsInStore(wc: Electron.WebContents, homeUrl: string): { execute: Execute; away(): boolean } {
  // Of the page that is there, not of one still on its way.
  const shown = (): string => (wc.isDestroyed() ? '' : wc.mainFrame.url);
  const inStore = (url: string): boolean => decideNavigation(homeUrl, NO_CONSENT, url).go === 'allow';
  const away = (): boolean => /^https?:/.test(shown()) && !inStore(shown());
  return {
    away,
    async execute(code, userGesture, atOnce) {
      while (!atOnce && !wc.isDestroyed() && wc.isLoadingMainFrame()) await new Promise((resolve) => setTimeout(resolve, LOADING_POLL_MS));
      if (away()) throw new LoginElsewhere();
      if (!inStore(shown())) throw new Error('nie ma strony hurtowni');
      return wc.mainFrame.executeJavaScript(code, userGesture);
    },
  };
}

/**
 * A hidden browser window in the store's own persistent session, or in `o.partition` when given
 * (a partition without `persist:` lives in memory only). It never leaves the store on its own, and elsewhere
 * it does nothing; `o.approved` takes the place of the sites the user let this store go to.
 */
export function createElectronDriver(store: GuardedStore & { resultsRequest?: string }, o: { partition?: string; approved?: Set<string> } = {}): PageDriver & { window: BrowserWindow } {
  const partition = o.partition ?? storePartition(store.id);
  prepareSession(partition);
  const window = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: { partition, backgroundThrottling: false, sandbox: true },
  });
  const wc = window.webContents;
  wc.setAudioMuted(true);
  const dispose = (): void => {
    if (!window.isDestroyed()) window.destroy();
  };
  const { execute, away } = scriptsInStore(wc, store.homeUrl);
  const driver = createPageDriver(wc, dispose, guardStoreWindow(window, store, o.approved), execute, away);
  const resultsRequest = store.resultsRequest === undefined ? undefined : watchRequest(wc, store.resultsRequest);
  return { ...driver, ...(resultsRequest ? { resultsRequest } : {}), window };
}

/**
 * Drives one page (a hidden window's or a view's); `dispose` gets rid of what holds it, `guard` keeps it in the store.
 * Every script goes through `execute`, which may refuse to run it. Electron holds a script back until the main frame has
 * loaded; with `atOnce` it is to run in the page as it is. `isAway` says whether the page is one of another site.
 */
export function createPageDriver(
  wc: Electron.WebContents,
  dispose: () => void,
  guard?: NavGuard,
  execute: Execute = (code, userGesture, atOnce) =>
    (atOnce ? wc.mainFrame : wc).executeJavaScript(code, userGesture),
  isAway: () => boolean = () => false,
): PageDriver {
  let awaySince: number | undefined;
  /** Asked again and again while somebody waits for the page, so it sees when that begins. */
  const awayFor = (): number | null => {
    if (wc.isDestroyed() || !isAway() || wc.isLoadingMainFrame()) {
      awaySince = undefined;
      return null;
    }
    return Date.now() - (awaySince ??= Date.now());
  };
  /** The page left the last question unanswered. */
  let silent = false;
  /** Null once a page that is not loading has owed an answer for ANSWER_MS, or is gone. */
  const noAnswer = (stop: AbortSignal): Promise<null> =>
    new Promise((resolve) => {
      let quietMs = 0;
      const timer = setInterval(() => {
        quietMs = !wc.isDestroyed() && wc.isLoadingMainFrame() ? 0 : quietMs + ANSWER_POLL_MS;
        if (quietMs >= ANSWER_MS || wc.isDestroyed()) resolve(null);
      }, ANSWER_POLL_MS);
      stop.addEventListener('abort', () => clearInterval(timer));
    });
  // Resolves as soon as the document is there to look at. Waiting for the full load would let one
  // slow advert or tracker hold up results that are already on the page.
  const load = (url: string) =>
    new Promise<void>((resolve, reject) => {
      wc.once('dom-ready', () => resolve());
      (guard ? guard.load(url) : wc.loadURL(url)).then(resolve, (e: unknown) => {
        // A redirect or a script-driven navigation cancels the first load; the page still arrives.
        if (isAbortedNavigation(e)) resolve();
        else if (e instanceof RefusedError) reject(e);
        else reject(new Error(describeLoadError(e)));
      });
    });

  return {
    async start(s: SearchStart) {
      await load(s.url);
      if (s.kind === 'form') {
        // Single-page shops draw their search box some time after the document has loaded.
        const deadline = Date.now() + 10000;
        while (true) {
          const late = Date.now() >= deadline;
          if (late || (await this.probe([s.inputSelector])) !== null) {
            try {
              if (await execute(sendSearchScript(s), true)) return;
              throw new SearchFieldMissing('nie znaleziono pola wyszukiwania');
            } catch (e) {
              // The page left for a login after the field was seen; it may still come back.
              if (late || !(e instanceof LoginElsewhere)) throw e;
            }
          }
          const movedTo = guard?.refusedHost() ?? null;
          if (movedTo !== null) throw new RefusedError(movedTo);
          if ((awayFor() ?? 0) >= AWAY_MS) throw new LoginElsewhere();
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
      }
    },
    async probe(selectors, atOnce) {
      silent = false;
      // The page shown is not the one asked for as long as that one is on its way.
      if (wc.isDestroyed() || (atOnce && wc.isWaitingForResponse())) return null;
      const look = `(${firstPresent.toString()})(${JSON.stringify(selectors)})`;
      const over = new AbortController();
      try {
        // Not before all of the document has been read: half a list would pass for the whole.
        const asked = execute(atOnce ? `document.readyState === 'loading' ? null : ${look}` : look, false, atOnce);
        const answer = await Promise.race([asked.then((hit) => ({ hit: hit as string | null })), noAnswer(over.signal)]);
        silent = answer === null;
        return answer?.hit ?? null;
      } catch {
        return null; // the page is mid-navigation
      } finally {
        over.abort();
      }
    },
    async loaded() {
      return !wc.isDestroyed() && !wc.isLoading() && !silent;
    },
    async snapshot(atOnce) {
      const html = (await execute('document.documentElement.outerHTML', false, atOnce)) as string;
      return { html, url: wc.getURL() };
    },
    refusedHost: () => guard?.refusedHost() ?? null,
    awayFor,
    dispose,
  };
}
