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
import { notSaved, saveForDiagnostics } from './diagnostics';
import { createElectronDriver, parseHtml, prepareStoreSession, storePartition } from './electronDriver';
import { approvedOrigins, type GuardedStore, guardStorePage, showAddress, type WindowGuard } from './navGuard';
import { isSelector } from './settings';
import { clearStoreSession, storeWindowOptions } from './storeWindows';
import { createTeachPage, onlyInStore, waitForCard } from './teachPage';
import { teachTargetOf, type TeachMode, wizardIsFor } from './teachTarget';

const WIDTH = 1500;
const HEIGHT = 900;
const PANEL_WIDTH = 360;
const GUEST_TIMEOUT_MS = 15_000;
const VIEW_CLOSE_WAIT_MS = 3_000;
/** Without `persist:` the session lives in memory only. */
const GUEST_PARTITION = 'teach-guest';

let current: BaseWindow | null = null;
/** The store the open wizard re-teaches, and how to close it for good (its store gone). */
let currentTarget: string | undefined;
let closeCurrent: (() => Promise<void>) | null = null;

/**
 * Closes the open wizard when it is re-teaching `id` (the store is being removed): nothing it does is saved
 * any more, and the returned promise resolves once its store page is gone, so the store's session can be
 * cleared safely afterwards.
 */
export async function closeTeachWindowFor(id: string): Promise<void> {
  if (current && !current.isDestroyed() && wizardIsFor(currentTarget, id) && closeCurrent) await closeCurrent();
}

interface StoreView {
  id: string;
  homeUrl: string;
  view: WebContentsView;
  /** The view's page; the view itself forgets it once it is gone. */
  wc: WebContents;
  guard: WindowGuard;
  page: TeachPage;
  /** Set once the page is being closed: closing it twice crashes Electron. */
  closed?: Promise<void>;
}

/**
 * The temporary guest search for the login check: one in-memory session (Electron never frees a partition's
 * session, so it is reused), wiped after every use; the page is closed. A guest goes nowhere outside the store, not even
 * where the user let the store go: whoever is sent there has not seen the results, so that counts as not checked.
 */
async function guestSearch(store: GuardedStore, start: SearchStart, card: string): Promise<{ html: string; url: string } | null> {
  const partition = GUEST_PARTITION;
  const driver = createElectronDriver(store, { partition, approved: new Set() });
  const refused = (): boolean => (driver.refusedHost?.() ?? null) !== null;
  try {
    const deadline = Date.now() + GUEST_TIMEOUT_MS;
    await driver.start(start);
    // A guest may see no cards at all; that page still tells whether login is needed. A verification does not.
    const probe: typeof driver.probe = (selectors) => (refused() ? Promise.reject(new Error('refused')) : driver.probe(selectors));
    if ((await waitForCard({ probe }, card, deadline)) === 'challenge') return null;
    const shot = await driver.snapshot();
    return refused() ? null : shot;
  } catch {
    return null;
  } finally {
    driver.dispose();
    const ses = session.fromPartition(partition);
    await ses.clearStorageData().catch(() => undefined);
    await ses.clearCache().catch(() => undefined);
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
  const wc = view.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e) => e.preventDefault());
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void wc.loadURL(`${devUrl}/teach.html`);
  else void wc.loadFile(join(__dirname, '../renderer/teach.html'));
  return view;
}

export function openTeachWindow(
  deps: { registry: StoreRegistry; getSettings: () => Settings },
  mode: TeachMode,
): void {
  if (current && !current.isDestroyed()) {
    if (current.isMinimized()) current.restore();
    current.focus();
    return;
  }
  const recipe = mode.kind === 'reteach' ? deps.registry.recipe(mode.id) : undefined;
  if (mode.kind === 'reteach' && !recipe) return;

  const title = recipe ? `Naucz od nowa — ${recipe.name}` : 'Dodaj hurtownię';
  const win = new BaseWindow({ width: WIDTH, height: HEIGHT, title, backgroundColor: '#f6f7f9', ...storeWindowOptions() });
  current = win;
  currentTarget = teachTargetOf(mode);
  /** Set when the store was removed meanwhile: from then on the wizard saves nothing. */
  let abandoned = false;
  const panel = panelView();
  const panelWc = panel.webContents;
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
  /** Removes and closes the store page; resolves once its page is really gone. */
  const closeView = (s: StoreView): Promise<void> => {
    const { wc } = s;
    if (s.closed) return s.closed;
    if (!win.isDestroyed()) win.contentView.removeChildView(s.view);
    if (wc.isDestroyed()) return Promise.resolve();
    // Bounded, so a page that never reports back cannot hold up whoever waits for it.
    s.closed = new Promise<void>((resolve) => {
      wc.once('destroyed', () => resolve());
      setTimeout(resolve, VIEW_CLOSE_WAIT_MS);
    });
    closePage(s.view);
    return s.closed;
  };
  /** Clears the sessions one after another, waiting for each; errors only mean there was nothing to clear. */
  const clearSessions = (ids: string[]): void => {
    void (async () => {
      for (const id of ids) await clearStoreSession(id).catch(() => undefined);
    })();
  };
  /** The store page, created when its address is known: a new store's address goes straight into its own session. */
  const openStore = (homeUrl: string): void => {
    const id = recipe?.id ?? recipeIdForHost(homeUrl);
    // Two addresses may share an id (a-b.pl and a.b.pl), but not the page: that one is kept to its own site.
    if (store?.id === id && isStoreUrl(store.homeUrl, homeUrl)) return;
    if (store) {
      // Another address after a failed one: the first page is of no use any more. Closed before its
      // session is cleared, so it cannot write into it again.
      void closeView(store);
      if (!recipe && store.id !== id) {
        used.delete(store.id);
        clearSessions([store.id]);
      }
    }
    if (!recipe) {
      used.add(id);
      // What was allowed in an earlier wizard that saved nothing no longer counts.
      approvedOrigins(id).clear();
    }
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
    store = { id, homeUrl, view, wc, guard, page: createTeachPage(wc, homeUrl, { load: guard.show, refusedHost: guard.refusedHost }) };
    layout();
  };
  const page = (): TeachPage => {
    if (!store) throw new Error('no store page yet');
    return store.page;
  };
  const lazyPage: TeachPage = {
    load: (url) => {
      if (!recipe) openStore(url);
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
  if (recipe) openStore(recipe.homeUrl);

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
        upsert: (r) => !abandoned && deps.registry.upsert(r),
      },
      preferVat: deps.getSettings().compareVat,
      now: () => new Date(),
      onState: (s) => {
        last = s;
        show(s);
        if (s.step === 'done' && !win.isDestroyed()) win.close();
      },
      onDiscard: (id, reteach) => {
        if (reteach) return;
        if (id) used.add(id);
        const ids = [...used];
        used.clear();
        // The page goes first, so nothing writes into the session once clearing has started.
        if (store) {
          void closeView(store);
          store = null;
        }
        clearSessions(ids);
      },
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
  ipcMain.handle(CHANNELS.teachSend, async (e, raw: unknown) => {
    // Only our panel speaks to the wizard; the store page has no way to reach this at all.
    if (e.sender !== panelWc) return;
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
  closeCurrent = async () => {
    abandoned = true;
    const s = store;
    store = null;
    // The store page goes first and is waited for; then the usual close path (nothing is saved).
    if (s) await closeView(s);
    if (!win.isDestroyed()) win.close();
  };
  win.on('closed', () => {
    if (current === win) {
      current = null;
      currentTarget = undefined;
      closeCurrent = null;
    }
    ipcMain.removeHandler(CHANNELS.teachSend);
    void controller
      .send({ type: 'closed' })
      .catch(() => undefined)
      .finally(() => {
        if (store) void closeView(store);
        closePage(panel);
      });
  });
  layout();
}
