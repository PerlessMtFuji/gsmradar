import { BrowserWindow, session, WebContentsView } from 'electron';
import { JSDOM } from 'jsdom';
import type { SearchStart } from '../core/adapter';
import { describeLoadError } from '../core/loadError';
import { acceptLanguage, storeIdOfPartition, storePartition } from '../core/pageLang';
import { type PageDriver, SearchFieldMissing } from '../core/runner';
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
  const ses = session.fromPartition(partition);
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
  return new JSDOM(html, { url }).window.document;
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

function firstPresent(selectors: string[]): string | null {
  return selectors.find((s) => document.querySelector(s) !== null) ?? null;
}

/**
 * A hidden browser window in the store's own persistent session, or in `o.partition` when given
 * (a partition without `persist:` lives in memory only). It never leaves the store on its own; `o.approved` takes the
 * place of the sites the user let this store go to.
 */
export function createElectronDriver(store: GuardedStore, o: { partition?: string; approved?: Set<string> } = {}): PageDriver & { window: BrowserWindow } {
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
  const driver = createPageDriver(wc, dispose, guardStoreWindow(window, store, o.approved));
  return { ...driver, window };
}

/**
 * Drives one page (a hidden window's or a view's); `dispose` gets rid of what holds it, `guard` keeps it in the store.
 * Every script goes through `execute`, which may refuse to run it.
 */
export function createPageDriver(
  wc: Electron.WebContents,
  dispose: () => void,
  guard?: NavGuard,
  execute: (code: string, userGesture?: boolean) => Promise<unknown> = (code, userGesture) => wc.executeJavaScript(code, userGesture),
): PageDriver {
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
        while (Date.now() < deadline && (await this.probe([s.inputSelector])) === null) {
          const movedTo = guard?.refusedHost() ?? null;
          if (movedTo !== null) throw new RefusedError(movedTo);
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        const found = await execute(sendSearchScript(s), true);
        if (!found) throw new SearchFieldMissing('nie znaleziono pola wyszukiwania');
      }
    },
    async probe(selectors) {
      if (wc.isDestroyed()) return null;
      try {
        return (await execute(`(${firstPresent.toString()})(${JSON.stringify(selectors)})`)) as string | null;
      } catch {
        return null; // the page is mid-navigation
      }
    },
    async loaded() {
      return !wc.isDestroyed() && !wc.isLoading();
    },
    async snapshot() {
      const html = (await execute('document.documentElement.outerHTML')) as string;
      return { html, url: wc.getURL() };
    },
    refusedHost: () => guard?.refusedHost() ?? null,
    dispose,
  };
}
