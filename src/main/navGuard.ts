// Keeps the pages of a store inside the store: every way a page or the program can take a window elsewhere goes through
// decideNavigation. Also the question about another site and the address in the window's title.
import { type BaseWindow, type BrowserWindow, dialog, shell, type WebContents } from 'electron';
import { describeLoadError } from '../core/loadError';
import { decideNavigation, movedMessage } from '../core/navPolicy';

export interface NavGuard {
  /**
   * Opens `url` if the policy lets it. Rejects with a RefusedError when the page wanted to go to an address that is not
   * allowed, and with Electron's own error when it did not open.
   */
  load(url: string): Promise<void>;
  /** The host the page last wanted to go to and was not let through; null once another page has opened. */
  refusedHost(): string | null;
}

/** Its message is fit for the user. */
export class RefusedError extends Error {
  constructor(host: string) {
    super(host === '' ? describeLoadError(undefined) : movedMessage(host));
  }
}

/** A page that keeps sending itself back to http gets this many https loads of one address in this time. */
const MAX_UPGRADES = 5;
const UPGRADES_WINDOW_MS = 30_000;

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

const isAborted = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'ERR_ABORTED';

/** Applies the policy to the main frame of `wc`; frames inside the page are left alone (captchas live there). */
export function guardNavigation(
  wc: WebContents,
  o: { homeUrl: string; approved: ReadonlySet<string>; onForeign(url: string): void },
): NavGuard {
  let refused: string | null = null;
  /** The load the guard started itself, in place of the one it stopped. */
  let takeover: Promise<void> | null = null;
  /** Addresses opened over https instead of http since the last page arrived. */
  const upgraded = new Set<string>();
  const upgradeTimes = new Map<string, number[]>();

  const refuse = (host: string): void => {
    if (host !== '') refused = host;
  };
  const mayUpgrade = (url: string): boolean => {
    const now = Date.now();
    const times = (upgradeTimes.get(url) ?? []).filter((t) => now - t < UPGRADES_WINDOW_MS);
    if (upgraded.has(url) || times.length >= MAX_UPGRADES) return false;
    upgraded.add(url);
    upgradeTimes.set(url, [...times, now]);
    return true;
  };
  /** Opens an allowed address in place of what the page asked for; done as soon as there is a document to look at. */
  const follow = (url: string): void => {
    takeover = new Promise((resolve, reject) => {
      // Not from inside the event of the navigation being stopped.
      setImmediate(() => {
        if (wc.isDestroyed()) return resolve();
        const ready = (): void => resolve();
        wc.once('dom-ready', ready);
        wc.loadURL(url)
          .then(resolve, reject)
          .finally(() => wc.off('dom-ready', ready));
      });
    });
    takeover.catch(() => undefined); // whoever waits for the load hears of it
  };

  const onNavigation = (e: { url: string; isMainFrame: boolean; preventDefault(): void }): void => {
    if (!e.isMainFrame) return;
    const decision = decideNavigation(o.homeUrl, o.approved, e.url);
    if (decision.go === 'allow') return;
    e.preventDefault();
    if (decision.go === 'upgrade' && mayUpgrade(decision.url)) return follow(decision.url);
    refuse(hostOf(e.url));
    if (decision.go === 'ask') o.onForeign(e.url);
  };
  wc.on('will-navigate', onNavigation);
  wc.on('will-redirect', onNavigation);
  wc.on('did-navigate', () => {
    refused = null;
    upgraded.clear();
  });
  // Links that want a new window open in this one, so they stay in the store's session and under this policy.
  // A refused one leaves the page where it is, so it does not count as the store having moved.
  wc.setWindowOpenHandler(({ url }) => {
    const decision = decideNavigation(o.homeUrl, o.approved, url);
    if (decision.go === 'allow') follow(url);
    else if (decision.go === 'upgrade' && mayUpgrade(decision.url)) follow(decision.url);
    else if (decision.go === 'ask') o.onForeign(url);
    return { action: 'deny' };
  });

  return {
    refusedHost: () => refused,
    async load(url) {
      refused = null;
      takeover = null;
      upgraded.clear();
      const decision = decideNavigation(o.homeUrl, o.approved, url);
      if (decision.go === 'ask' || decision.go === 'block') {
        refuse(hostOf(url));
        if (decision.go === 'ask') o.onForeign(url);
        throw new RefusedError(hostOf(url));
      }
      let loading = wc.loadURL(decision.go === 'upgrade' ? decision.url : url);
      while (true) {
        const failure = await loading.then(
          () => null,
          (error: unknown) => ({ error }),
        );
        if (takeover !== null) {
          loading = takeover;
          takeover = null;
        } else if (failure === null) {
          return;
        } else if (refused !== null) {
          throw new RefusedError(refused);
        } else {
          throw failure.error;
        }
      }
    },
  };
}

const approvals = new Map<string, Set<string>>();

/** The origins the user let the store's pages go to; forgotten when the program ends. */
export function approvedOrigins(storeId: string): Set<string> {
  let origins = approvals.get(storeId);
  if (!origins) approvals.set(storeId, (origins = new Set()));
  return origins;
}

/** Keeps `{host} — {name}` in the window's title: the page cannot change it, so the user always sees where they are. */
export function showAddress(win: BaseWindow, wc: WebContents, name: string): void {
  const show = (url: string): void => {
    if (win.isDestroyed()) return;
    const host = hostOf(url);
    win.setTitle(host === '' ? name : `${host} — ${name}`);
  };
  // Only a BrowserWindow takes its title from the page.
  (win as BrowserWindow).on('page-title-updated', (e) => e.preventDefault());
  wc.on('did-navigate', (_e, url) => show(url));
  // An error page is no page of that host; -3 is only a cancelled load, the page before it stays.
  wc.on('did-fail-load', (_e, code, _description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) show('');
  });
  show(wc.getURL());
}

const asking = new WeakSet<BaseWindow>();

/** Asks whether the page may go to `url` (https, another site); one question at a time, and only in a window the user sees. */
export async function askForeign(win: BaseWindow, name: string, url: string, allow: () => void): Promise<void> {
  if (!win.isVisible() || asking.has(win)) return;
  asking.add(win);
  try {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['Anuluj', 'Otwórz w mojej przeglądarce', 'Zezwól w tym oknie'],
      defaultId: 0,
      cancelId: 0,
      message: `Strona hurtowni ${name} chce przejść do ${hostOf(url)}. Wpisuj tam hasło tylko wtedy, gdy znasz ten adres.`,
    });
    if (win.isDestroyed()) return;
    if (response === 1 && new URL(url).protocol === 'https:') await shell.openExternal(url);
    else if (response === 2) allow();
  } finally {
    asking.delete(win);
  }
}

/** Runs inside the window: puts the reason on a page with nothing to look at, and never over a real one. */
function fillBlankPage(reason: string): void {
  const { body } = document;
  if (!body || body.innerText.trim() !== '' || body.querySelector('img, svg, canvas, video, iframe, input, button')) return;
  const p = document.createElement('p');
  p.textContent = reason;
  p.style.cssText = 'margin: 48px; font: 18px/1.5 "Segoe UI", sans-serif; color: #1f2933';
  body.append(p);
}

export interface GuardedStore {
  id: string;
  name: string;
  homeUrl: string;
}

export interface WindowGuard extends NavGuard {
  /** Opens a page for the user: when there is none to show, the window says why. False when it did not open. */
  open(url: string): Promise<boolean>;
}

const guards = new WeakMap<BrowserWindow, WindowGuard>();

/** The guard given to the window by guardStoreWindow. */
export const guardOf = (win: BrowserWindow): WindowGuard | undefined => guards.get(win);

/** Guards a store's own window or a hidden search window: a hidden one refuses other sites, a visible one asks. */
export function guardStoreWindow(win: BrowserWindow, store: GuardedStore): WindowGuard {
  const wc = win.webContents;
  const approved = approvedOrigins(store.id);
  const guard = guardNavigation(wc, {
    homeUrl: store.homeUrl,
    approved,
    onForeign: (url) => {
      const allow = (): void => {
        approved.add(new URL(url).origin);
        void open(url);
      };
      askForeign(win, store.name, url, allow).catch(() => undefined);
    },
  });
  const explain = (reason: string): void => {
    if (win.isDestroyed() || !win.isVisible()) return;
    const text = JSON.stringify(`${store.name}: ${reason}`);
    // Asked of the frame: a window whose first page was refused has no address, and `wc` would wait for one.
    void wc.mainFrame.executeJavaScript(`(${fillBlankPage.toString()})(${text})`).catch(() => undefined);
  };
  const open = async (url: string): Promise<boolean> => {
    try {
      await guard.load(url);
    } catch (e) {
      // Another page took over; that one speaks for itself.
      if (isAborted(e)) return true;
      explain(e instanceof RefusedError ? e.message : describeLoadError(e));
      return false;
    }
    // The page opened and a script in it wanted to go on: there may be nothing in it.
    const host = guard.refusedHost();
    if (host !== null) explain(movedMessage(host));
    return true;
  };
  // Pages the program did not open itself: a link, or the https page in place of an http one.
  wc.on('did-fail-load', (_e, code, description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) explain(describeLoadError({ code: description }));
  });
  const windowGuard: WindowGuard = { ...guard, open };
  guards.set(win, windowGuard);
  return windowGuard;
}
