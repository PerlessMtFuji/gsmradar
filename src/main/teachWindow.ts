// The store wizard's window: the store page on the left (the store's own session, sandboxed, no program API),
// the wizard panel on the right (our page with a narrow preload). One wizard window at a time.
import { BaseWindow, ipcMain, Menu, session, type WebContents, WebContentsView } from 'electron';
import { join } from 'node:path';
import type { SearchStart } from '../core/adapter';
import { isStoreUrl } from '../core/diagnostics';
import { mayExplain } from '../core/navPolicy';
import { recipeIdForHost, type StoreRegistry } from '../core/recipeStore';
import { createTeachController, type TeachPage } from '../core/teachController';
import { hostName } from '../core/teachDraft';
import { initialTeachState, type TeachState } from '../core/teachFlow';
import { CHANNELS, panelEvent } from '../shared/api';
import type { Settings } from '../shared/types';
import { showOwnPage } from './appPages';
import { notSaved, saveForDiagnostics } from './diagnostics';
import { createElectronDriver, parseHtml, prepareStoreSession, storePartition } from './electronDriver';
import { approvedOrigins, type GuardedStore, guardStorePage, showAddress, type WindowGuard } from './navGuard';
import { isSelector } from './settings';
import { MSG_SESSION_BUSY, type StoreCleaner } from './storeCleaner';
import { refusedAsBusy, storeWindowOptions, tellNotCleared } from './storeWindows';
import { createTeachPage, limited, onlyInStore, waitForCard } from './teachPage';
import { teachTargetOf, type TeachMode, wizardIsFor } from './teachTarget';
import { trustedHandle } from './trustedIpc';

const WIDTH = 1500;
const HEIGHT = 900;
const PANEL_WIDTH = 360;
const GUEST_TIMEOUT_MS = 15_000;
/** What the guest search gets on top of that to read the page, before it is given up. */
const GUEST_GRACE_MS = 5_000;
const GUEST_WIPE_MS = 5_000;
const MSG_NOT_CLEARED_YET = 'Nie udało się wyczyścić poprzedniej sesji tej hurtowni. Sprawdź, czy na dysku jest wolne miejsce, i spróbuj jeszcze raz.';
/** The session of a store being added is written down before it is used; without that it could stay on the disk for good. */
const MSG_NOT_RESERVED = 'Nie udało się zapisać danych programu, więc nie otwieram tej strony. Sprawdź, czy na dysku jest wolne miejsce, i spróbuj jeszcze raz.';
/** Guest sessions that have been wiped and are free to use again. Without `persist:` they live in memory only. */
const cleanGuests: string[] = [];
let guestsMade = 0;

let current: BaseWindow | null = null;
/** The store whose session the open wizard uses now, and how to close it for good (that session is being cleared). */
let currentTarget: string | undefined;
let closeCurrent: (() => void) | null = null;
/** Store pages being closed. Closing one twice crashes Electron. */
const leaving = new Map<StoreView, Promise<void>>();

/**
 * Closes the wizard when it has the store `id` open: nothing it does is saved any more. Resolves once no page of a wizard
 * is left in the store's session, also one the wizard closed itself.
 */
export async function closeTeachWindowFor(id: string): Promise<void> {
  if (current && !current.isDestroyed() && wizardIsFor(currentTarget, id)) closeCurrent?.();
  await Promise.all([...leaving].map(([page, gone]) => (page.id === id ? gone : undefined)));
}

interface StoreView {
  id: string;
  homeUrl: string;
  view: WebContentsView;
  /** The view's page; the view itself forgets it once it is gone. */
  wc: WebContents;
  guard: WindowGuard;
  page: TeachPage;
}

/**
 * The temporary guest search for the login check: an in-memory session, wiped after every use and only then used again
 * (Electron never frees a partition's session); the page is closed. A guest goes nowhere outside the store, not even
 * where the user let the store go: whoever is sent there has not seen the results, so that counts as not checked. The
 * same goes for a page that does not answer in time.
 */
export async function guestSearch(store: GuardedStore, start: SearchStart, card: string): Promise<{ html: string; url: string } | null> {
  const partition = cleanGuests.pop() ?? `teach-guest-${(guestsMade += 1)}`;
  const driver = createElectronDriver(store, { partition, approved: new Set() });
  const refused = (): boolean => (driver.refusedHost?.() ?? null) !== null;
  try {
    const deadline = Date.now() + GUEST_TIMEOUT_MS;
    return await limited(GUEST_TIMEOUT_MS + GUEST_GRACE_MS, (script) => script(), async () => {
      await driver.start(start);
      // A guest may see no cards at all; that page still tells whether login is needed. A verification does not.
      const probe: typeof driver.probe = (selectors) => (refused() ? Promise.reject(new Error('refused')) : driver.probe(selectors));
      if ((await waitForCard({ probe }, card, deadline)) === 'challenge') return null;
      const shot = await driver.snapshot();
      return refused() ? null : shot;
    });
  } catch {
    return null;
  } finally {
    driver.dispose();
    const ses = session.fromPartition(partition);
    const wiped = limited(GUEST_WIPE_MS, (script) => script(), () => Promise.all([ses.clearStorageData(), ses.clearCache()]));
    await wiped.then(() => cleanGuests.push(partition)).catch(() => undefined);
  }
}

function storeView(id: string): WebContentsView {
  prepareStoreSession(id);
  return new WebContentsView({
    webPreferences: { partition: storePartition(id), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
}

/** Closes the page of a view. A view whose page is gone has none, and closing that page then crashes Electron. */
function closePage(view: WebContentsView): void {
  const wc = view.webContents as WebContents | undefined;
  if (wc && !wc.isDestroyed()) wc.close();
}

function panelView(): WebContentsView {
  const view = new WebContentsView({
    webPreferences: {
      preload: join(__dirname, '../preload/teachPreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  return view;
}

export function openTeachWindow(
  deps: { registry: StoreRegistry; cleaner: Pick<StoreCleaner, 'busy' | 'clear' | 'unsaved' | 'reserve' | 'release'>; getSettings: () => Settings },
  mode: TeachMode,
): void {
  if (current && !current.isDestroyed()) {
    if (current.isMinimized()) current.restore();
    current.focus();
    return;
  }
  const recipe = mode.kind === 'reteach' ? deps.registry.recipe(mode.id) : undefined;
  if (mode.kind === 'reteach' && (!recipe || refusedAsBusy(recipe))) return;

  const title = recipe ? `Naucz od nowa — ${recipe.name}` : 'Dodaj hurtownię';
  const win = new BaseWindow({ width: WIDTH, height: HEIGHT, title, backgroundColor: '#f6f7f9', ...storeWindowOptions() });
  current = win;
  currentTarget = teachTargetOf(mode);
  /** Set when the store's session is being cleared: from then on the wizard saves nothing. */
  let abandoned = false;
  const panel = panelView();
  const panelWc = panel.webContents;
  const panelAddress = showOwnPage(panelWc, 'teach');
  win.contentView.addChildView(panel);

  let store: StoreView | null = null;
  /** Sessions of a new store that were used in this wizard; cleared when it ends without saving. */
  const used = new Set<string>();
  let last: TeachState = initialTeachState(recipe ? 'reteach' : 'new', recipe?.homeUrl);

  const layout = (): void => {
    if (win.isDestroyed()) return;
    const { width, height } = win.getContentBounds();
    const left = Math.max(0, width - PANEL_WIDTH);
    store?.view.setBounds({ x: 0, y: 0, width: left, height });
    panel.setBounds({ x: left, y: 0, width: width - left, height });
  };
  /** Removes and closes the store page, if any; `leaving` tells when it is gone. */
  const leaveStore = (): void => {
    const s = store;
    if (!s) return;
    store = null;
    if (current === win) currentTarget = undefined;
    if (!win.isDestroyed()) {
      win.contentView.removeChildView(s.view);
      win.setTitle(title);
    }
    if (s.wc.isDestroyed()) return;
    leaving.set(s, new Promise((resolve) => {
      s.wc.once('destroyed', () => {
        leaving.delete(s);
        resolve();
      });
    }));
    closePage(s.view);
  };
  const clearSessions = (ids: string[]): void => {
    // A store on the list keeps its login.
    const mine = ids.filter((id) => !deps.registry.find(id));
    for (const id of ids) if (!mine.includes(id)) deps.cleaner.release(id);
    void Promise.all(mine.map((id) => deps.cleaner.clear(id))).then((clean) => {
      if (clean.includes(false)) void tellNotCleared();
    });
  };
  /** The end of a wizard that saved nothing: a new store leaves no session behind. */
  const discard = (): void => {
    if (recipe) return;
    leaveStore();
    const ids = [...used];
    used.clear();
    clearSessions(ids);
  };
  /**
   * Opens the page of a new store in the store's own session, unless it is there; waits while that session is being cleared
   * after an earlier try. Gives the reason, for the user, when that session cannot be used now, and null once the page is there.
   */
  const openNewStore = async (homeUrl: string): Promise<string | null> => {
    const id = recipeIdForHost(homeUrl);
    // Stores that share an id do not share the page: that one is kept to its own site.
    if (store?.id === id && isStoreUrl(store.homeUrl, homeUrl)) return null;
    const before = store?.id;
    // Another address after a failed one: the first page is of no use any more.
    leaveStore();
    if (before !== undefined && before !== id) {
      used.delete(before);
      clearSessions([before]);
    }
    if (deps.cleaner.busy(id) && !(await deps.cleaner.clear(id))) {
      return deps.cleaner.unsaved().includes(id) ? MSG_NOT_CLEARED_YET : MSG_SESSION_BUSY;
    }
    if (abandoned || win.isDestroyed() || last.step === 'done') throw new Error('the wizard has ended');
    // Before the page opens: the program may end at any moment from then on.
    if (!deps.cleaner.reserve(id)) return MSG_NOT_RESERVED;
    used.add(id);
    // What was allowed for another store with this id does not count for this one.
    approvedOrigins(id).clear();
    openStore(id, homeUrl);
    return null;
  };
  const openStore = (id: string, homeUrl: string): void => {
    const view = storeView(id);
    win.contentView.addChildView(view);
    const wc = view.webContents;
    const guard = guardStorePage(win, wc, { id, name: recipe?.name ?? hostName(homeUrl), homeUrl }, {
      // The address step follows a store that has moved by itself, and the panel says how that ended.
      quiet: () => last.step === 'address',
      // Nothing of ours runs on other sites.
      mayWrite: () => mayExplain(homeUrl, wc.mainFrame.origin, wc.getURL()),
    });
    showAddress(win, wc, title);
    currentTarget = id;
    store = { id, homeUrl, view, wc, guard, page: createTeachPage(wc, homeUrl, { load: guard.show, refusedHost: guard.refusedHost }) };
    layout();
  };
  const page = (): TeachPage => {
    if (!store) throw new Error('no store page yet');
    return store.page;
  };
  const lazyPage: TeachPage = {
    load: async (url) => {
      const refused = recipe ? null : await openNewStore(url);
      if (refused !== null) return { ok: false, title: '', refused };
      return page().load(url);
    },
    snapshot: () => page().snapshot(),
    look: () => page().look(),
    loginPage: () => store?.page.loginPage() ?? null,
    pointed: (part) => page().pointed(part),
    begin: (start) => page().begin(start),
    search: (start, card, timeoutMs, opts) => page().search(start, card, timeoutMs, opts),
    highlight: async (mark) => (store ? store.page.highlight(mark) : undefined),
    pick: (onAway) => page().pick(onAway),
    stopPick: async () => (store ? store.page.stopPick() : undefined),
  };
  if (recipe) openStore(recipe.id, recipe.homeUrl);

  const show = (s: TeachState): void => {
    if (!panelWc.isDestroyed()) panelWc.send(CHANNELS.teachState, s);
  };
  panelWc.on('did-finish-load', () => show(last));

  // Guessing runs in this process (jsdom, about a second per step); the panel shows "Sprawdzam…" meanwhile.
  const controller = createTeachController(
    {
      page: lazyPage,
      guestSearch: (start, card) =>
        guestSearch({ id: store?.id ?? 'teach', name: recipe?.name ?? '', homeUrl: store?.homeUrl ?? start.url }, start, card),
      parse: parseHtml,
      isSelector,
      // A store removed while being taught again stays removed.
      registry: {
        hasHost: (url) => deps.registry.hasHost(url),
        takenBy: (url) => deps.registry.takenBy(url),
        upsert: (r) => {
          if (abandoned || !deps.registry.upsert(r)) return false;
          deps.cleaner.release(r.id);
          return true;
        },
      },
      preferVat: deps.getSettings().compareVat,
      now: () => new Date(),
      onState: (s) => {
        last = s;
        show(s);
        if (s.step === 'done' && !win.isDestroyed()) win.close();
      },
      onDiscard: discard,
      saveDiagnostics: () => {
        if (!store) return;
        const { id, homeUrl, wc } = store;
        // Only the reading needs the store's page: what the user then agrees to save is what was read there.
        onlyInStore(wc, homeUrl)(() => saveForDiagnostics(win, id, wc)).catch(notSaved);
      },
    },
    recipe ? { kind: 'reteach', recipe } : { kind: 'new' },
  );

  ipcMain.removeHandler(CHANNELS.teachSend);
  // Only our panel speaks to the wizard; the store page has no way to reach this at all.
  trustedHandle(panelWc, panelAddress, CHANNELS.teachSend, async (raw) => {
    const event = panelEvent(raw);
    if (!event) return;
    try {
      await controller.send(event);
    } catch {
      // The controller answers its own failures; nothing for the panel to do.
    }
  });

  const back = (): void => {
    store?.guard.mayAskAgain();
    store?.wc.navigationHistory.goBack();
  };
  const refresh = (): void => {
    if (!store) return;
    const { guard, homeUrl, wc } = store;
    if (!/^https:/.test(wc.getURL())) return void guard.open(homeUrl);
    guard.mayAskAgain();
    wc.reload();
  };
  win.setMenu(
    Menu.buildFromTemplate([
      { label: 'Wstecz', click: back },
      { label: 'Odśwież', accelerator: 'F5', click: refresh },
    ]),
  );
  win.on('resize', layout);
  closeCurrent = () => {
    abandoned = true;
    // The store page goes first; then the usual close path (nothing is saved).
    leaveStore();
    if (!win.isDestroyed()) win.close();
  };
  win.on('closed', () => {
    if (current === win) {
      current = null;
      currentTarget = undefined;
      closeCurrent = null;
    }
    ipcMain.removeHandler(CHANNELS.teachSend);
    // At once: no page may stay in the session once nobody sees it, and the program may be ending, so what is to be
    // cleared must be written down now.
    leaveStore();
    if (last.step !== 'done') discard();
    void controller
      .send({ type: 'closed' })
      .catch(() => undefined)
      .finally(() => closePage(panel));
  });
  layout();
}
