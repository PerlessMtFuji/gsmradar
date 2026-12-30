// Keeps the pages of a store inside the store: every way a page or the program can take a window elsewhere goes through
// decideNavigation. Also the question about another site and the address in the window's title.
import { type BaseWindow, type BrowserWindow, dialog, shell, type WebContents } from 'electron';
import { describeLoadError } from '../core/loadError';
import { decideNavigation, movedMessage } from '../core/navPolicy';
import { browserUrl, siteRoot } from '../core/storeUrl';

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

/** How many https loads in a row may take the place of http ones before a page has to arrive. */
const MAX_UPGRADES_IN_A_ROW = 5;
/** How many may in this time when pages do arrive, but nobody touches them: a page that sends itself back to http. */
const MAX_UPGRADES = 10;
const UPGRADES_WINDOW_MS = 30_000;

/** What a person does to a page. Not the pointer passing over it, and not a key held or let go after answering a question. */
const ACTS = new Set(['mouseDown', 'rawKeyDown', 'keyDown', 'touchStart', 'gestureTap']);

/** Calls `cb` whenever the user acts on the page. Scripts in the page cannot cause it. */
function onUserAct(wc: WebContents, cb: () => void): void {
  wc.on('input-event', (_e, input) => {
    if (ACTS.has(input.type) && !input.modifiers?.includes('isautorepeat')) cb();
  });
}

/** The host of an address, with its port if any; '' when it has none. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

const isAborted = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'ERR_ABORTED';

/**
 * Applies the policy to the main frame of `wc`; frames inside the page are left alone (captchas live there).
 * `followNewWindows` says whether an allowed address meant for a new window opens in this one (default: always).
 */
export function guardNavigation(
  wc: WebContents,
  o: { homeUrl: string; approved: ReadonlySet<string>; onForeign(url: string): void; followNewWindows?(): boolean },
): NavGuard {
  let refused: string | null = null;
  /** The load the guard started itself, in place of the one it stopped. */
  let takeover: Promise<void> | null = null;
  /** Addresses opened over https instead of http since the last page arrived. */
  const upgraded = new Set<string>();
  /** When that happened lately, for any address, since the user last acted on the page. */
  let upgradeTimes: number[] = [];

  const refuse = (host: string): void => {
    if (host !== '') refused = host;
  };
  const mayUpgrade = (url: string): boolean => {
    const now = Date.now();
    upgradeTimes = upgradeTimes.filter((t) => now - t < UPGRADES_WINDOW_MS);
    if (upgraded.has(url) || upgraded.size >= MAX_UPGRADES_IN_A_ROW || upgradeTimes.length >= MAX_UPGRADES) return false;
    upgraded.add(url);
    upgradeTimes.push(now);
    return true;
  };
  const forgetUpgrades = (): void => {
    upgraded.clear();
    upgradeTimes = [];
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
  onUserAct(wc, forgetUpgrades);
  // Links that want a new window open in this one, so they stay in the store's session and under this policy.
  // A refused one leaves the page where it is, so it does not count as the store having moved.
  wc.setWindowOpenHandler(({ url }) => {
    if (o.followNewWindows?.() === false) return { action: 'deny' };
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
      forgetUpgrades();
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

/** The origins the user let the store's pages go to; forgotten when the program ends or the store's session is cleared. */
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

export interface ForeignQuestion {
  /** Asks whether the page may go to `url` (https, another site); does nothing when it is no time to ask. */
  ask(url: string, allow: () => void): Promise<void>;
  /** The program opens a page or the user acts outside the page: the next question may come. */
  mayAskAgain(): void;
}

/**
 * The question about another site for the page `wc` of `win`: one at a time, only in a window the user sees, and once
 * answered not again, about any site, until the user acts on the page. So no page can ask until it gets a yes.
 */
export function foreignQuestion(win: BaseWindow, wc: WebContents, name: string): ForeignQuestion {
  let asking = false;
  let answered = false;
  const mayAskAgain = (): void => {
    answered = false;
  };
  onUserAct(wc, mayAskAgain);
  return {
    mayAskAgain,
    async ask(url, allow) {
      if (asking || answered || !win.isVisible()) return;
      asking = true;
      let response = 0;
      try {
        ({ response } = await dialog.showMessageBox(win, {
          type: 'question',
          buttons: ['Anuluj', 'Otwórz w mojej przeglądarce', 'Zezwól w tym oknie'],
          defaultId: 0,
          cancelId: 0,
          message: `Strona hurtowni ${name} chce przejść do ${hostOf(url)}. Wpisuj tam hasło tylko wtedy, gdy znasz ten adres.`,
        }));
      } finally {
        asking = false;
        answered = true;
      }
      if (win.isDestroyed() || wc.isDestroyed()) return;
      // Without what the store hands over to a login: it is of use only in this window.
      if (response === 1 && new URL(url).protocol === 'https:') await shell.openExternal(browserUrl(url, { login: true }) ?? siteRoot(url)!);
      else if (response === 2) allow();
    },
  };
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
  /** The same, but rejects as `load` does when the page did not open. */
  show(url: string): Promise<void>;
  /** The user acted on the window outside its page (a menu): another site may be asked about again. */
  mayAskAgain(): void;
}

export interface PageGuardOptions {
  /** As in guardNavigation. */
  followNewWindows?(): boolean;
  /** While it holds nobody is asked and nothing is written in the page: whoever opened it handles a refusal. */
  quiet?(): boolean;
  /** Whether the program may write the reason in the document shown now (default: always). */
  mayWrite?(): boolean;
}

const guards = new WeakMap<BrowserWindow, WindowGuard>();

/** The guard given to the window by guardStoreWindow. */
export const guardOf = (win: BrowserWindow): WindowGuard | undefined => guards.get(win);

/** Guards the page `wc` of a store shown in `win`: asks about other sites, and says why when there is no page to look at. */
export function guardStorePage(
  win: BaseWindow,
  wc: WebContents,
  store: GuardedStore,
  o: PageGuardOptions = {},
  approved: Set<string> = approvedOrigins(store.id),
): WindowGuard {
  const question = foreignQuestion(win, wc, store.name);
  const guard = guardNavigation(wc, {
    homeUrl: store.homeUrl,
    approved,
    followNewWindows: o.followNewWindows,
    onForeign: (url) => {
      if (o.quiet?.()) return;
      const allow = (): void => {
        approved.add(new URL(url).origin);
        void open(url);
      };
      question.ask(url, allow).catch(() => undefined);
    },
  });
  const explain = (reason: string): void => {
    if (win.isDestroyed() || wc.isDestroyed() || !win.isVisible() || o.quiet?.() || o.mayWrite?.() === false) return;
    const text = JSON.stringify(`${store.name}: ${reason}`);
    // Asked of the frame: a window whose first page was refused has no address, and `wc` would wait for one.
    void wc.mainFrame.executeJavaScript(`(${fillBlankPage.toString()})(${text})`).catch(() => undefined);
  };
  const show = async (url: string): Promise<void> => {
    question.mayAskAgain();
    try {
      await guard.load(url);
    } catch (e) {
      // Another page took over; that one speaks for itself.
      if (!isAborted(e)) explain(e instanceof RefusedError ? e.message : describeLoadError(e));
      throw e;
    }
  };
  const open = (url: string): Promise<boolean> => show(url).then(() => true, isAborted);
  // A page that opened and wanted to go on by itself: there may be nothing in it.
  wc.on('did-stop-loading', () => {
    const host = guard.refusedHost();
    if (host !== null) explain(movedMessage(host));
  });
  // Pages the program did not open itself: a link, or the https page in place of an http one.
  wc.on('did-fail-load', (_e, code, description, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) explain(describeLoadError({ code: description }));
  });
  return { ...guard, open, show, mayAskAgain: question.mayAskAgain };
}

/**
 * Guards a store's own window or a hidden search window. A hidden one refuses other sites and ignores new windows (a
 * pop-up would take the results away before they are read), a visible one asks and follows.
 */
export function guardStoreWindow(win: BrowserWindow, store: GuardedStore, approved?: Set<string>): WindowGuard {
  const guard = guardStorePage(win, win.webContents, store, { followNewWindows: () => win.isVisible() }, approved);
  guards.set(win, guard);
  return guard;
}
