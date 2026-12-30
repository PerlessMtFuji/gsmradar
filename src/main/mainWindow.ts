// The program's main window: how it is made and what its page may ask the program for.
import { app, BrowserWindow, dialog, shell } from 'electron';
import { join } from 'node:path';
import type { StoreRegistry } from '../core/recipeStore';
import { readingInDoubt } from '../core/runner';
import { storeInfos } from '../core/storeInfo';
import { createThumbRegistry, withThumbnails } from '../core/thumbnails';
import { createUpdates, releaseUrl, type Updates, type UpdateSource } from '../core/updates';
import { CHANNELS, type StoreInfo } from '../shared/api';
import { dropStore, enableStore, sanitizeSettings } from '../shared/settings';
import type { Settings, StoreStatus } from '../shared/types';
import { ownAddress, showOwnPage } from './appPages';
import { clearDiagnostics, countDiagnostics, lastDiagnostics, logTimeout } from './diagnostics';
import { parseHtml } from './electronDriver';
import { openOffer } from './openOffer';
import { closeStorePages } from './programCleaner';
import { removeStore } from './removeStore';
import { sendReport } from './report';
import { createSearchSession, type SearchSession } from './searchSession';
import { loadLexicon, loadSettings, resetLexicon, saveLexicon, saveSettings } from './settings';
import type { StoreCleaner } from './storeCleaner';
import { createSearchDriver, goingAway, logOut, onStoreWindowLeft, openLoginPage, openStoreWindow, revealSearchWindow, storeWindowOptions, tellNotCleared } from './storeWindows';
import { openTeachWindow } from './teachWindow';
import { serveThumbnails } from './thumbnails';
import { trustedHandle } from './trustedIpc';
import type { Place } from './windowPlace';

const UPDATE_CHECK_MS = 4 * 60 * 60_000;

/** The window opens at `place` (see `keepPlace`), or in the middle of the screen in its first size. */
export function createMainWindow(place: Place | null = null): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    ...place?.bounds,
    title: 'GSMRadar',
    webPreferences: {
      preload: join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
    ...storeWindowOptions(),
  });
  win.setMenuBarVisibility(false);
  showOwnPage(win.webContents, 'index');
  return win;
}

/** Answers a channel for the page of the main window alone. */
const handleFor =
  (mainWindow: BrowserWindow) =>
  (channel: string, fn: (...args: unknown[]) => unknown): void =>
    trustedHandle(mainWindow.webContents, ownAddress('index'), channel, fn);

/** Answers the window's requests; returns how to read the settings as they are now, and the searches. */
export function registerIpc(
  mainWindow: BrowserWindow,
  registry: StoreRegistry,
  cleaner: StoreCleaner,
  opts: { smoke: boolean },
): { getSettings: () => Settings; search: SearchSession } {
  const handle = handleFor(mainWindow);
  let settings = loadSettings();
  // The smoke check searches every store it runs on, whatever the user selected; the selection on disk stays.
  // Its clicked offer must open in the store's own window, never in the developer's browser.
  if (opts.smoke) settings = { ...settings, enabledStores: registry.all().map((a) => a.id), openOffersInBrowser: false, startDone: true };
  const teachDeps = { registry, cleaner, getSettings: () => settings };
  const homeUrlOf = (storeId: string): string => registry.find(storeId)?.homeUrl ?? '';

  // The newest search page per store. It outlives its search only when a bot check stopped it.
  const searchWindows = new Map<string, BrowserWindow>();
  const lastStatus = new Map<string, StoreStatus>();

  /** Stores the program has shown so far; one that appears later was just added by the user. */
  const known = new Set(registry.all().map((a) => a.id));

  registry.onChange((id) => {
    if (!registry.find(id)) known.delete(id);
    else if (!known.has(id)) {
      known.add(id);
      // Adding a store is choosing it: it is searched from the next search on.
      settings = saveSettings(enableStore(settings, id));
    }
    // A store taught again (or removed): its last search said nothing about the new reading, so a click on
    // its chip must not open the wizard again.
    lastStatus.delete(id);
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send(CHANNELS.storesChanged, storeInfos(registry));
  });

  // Image addresses never reach the renderer; it gets tokens served through the store's session.
  const thumbs = createThumbRegistry();
  serveThumbnails(thumbs, homeUrlOf, cleaner.busy);
  let thumbsSearchId: number | undefined;

  const session = createSearchSession({
    getAdapters: () => registry.all(),
    makeDriver: (storeId) => {
      const store = registry.find(storeId);
      if (!store) throw new Error('nie ma takiej hurtowni');
      const stale = searchWindows.get(storeId);
      if (stale && !stale.isDestroyed() && !stale.isVisible()) stale.destroy();
      const driver = createSearchDriver(store);
      searchWindows.set(storeId, driver.window);
      return driver;
    },
    parse: parseHtml,
    getSettings: () => settings,
    onTimeout: logTimeout,
    emit: (update) => {
      lastStatus.set(update.storeId, update.status);
      if (update.searchId !== thumbsSearchId) {
        thumbs.clear();
        thumbsSearchId = update.searchId;
      }
      const outgoing = withThumbnails(update, thumbs, homeUrlOf(update.storeId));
      if (!mainWindow.isDestroyed()) mainWindow.webContents.send(CHANNELS.storeUpdate, outgoing);
    },
  });

  onStoreWindowLeft(() => session.forgetRepeat());

  handle(CHANNELS.search, (query: unknown) => {
    const q = typeof query === 'string' ? query.trim() : '';
    return q === '' ? 0 : session.search(q);
  });
  handle(CHANNELS.getStores, (): StoreInfo[] => storeInfos(registry));
  handle(CHANNELS.getSettings, () => settings);
  handle(CHANNELS.setSettings, (next: unknown) => {
    const clean = sanitizeSettings(next);
    // A store taken out of the selection stops searching at once and forgets what its last search said.
    for (const id of settings.enabledStores) {
      if (clean.enabledStores.includes(id)) continue;
      session.cancel(id);
      lastStatus.delete(id);
      // A page kept for a bot check has no one left to show it to.
      const kept = searchWindows.get(id);
      searchWindows.delete(id);
      if (kept && !kept.isDestroyed() && !kept.isVisible()) kept.destroy();
    }
    // The smoke check's forced selection must never replace the user's own on disk.
    return (settings = opts.smoke ? clean : saveSettings(clean));
  });
  handle(CHANNELS.getLexicon, () => loadLexicon());
  handle(CHANNELS.setLexicon, (l: unknown) => saveLexicon(l));
  handle(CHANNELS.resetLexicon, () => resetLexicon());
  handle(CHANNELS.logOut, (storeId: unknown) => {
    if (storeId === null) return logOut(mainWindow, registry.all(), true);
    const store = typeof storeId === 'string' ? registry.find(storeId) : undefined;
    return store && logOut(mainWindow, [store], false);
  });
  handle(CHANNELS.openStore, (storeId: unknown, url: unknown) => {
    const adapter = typeof storeId === 'string' ? registry.find(storeId) : undefined;
    if (!adapter) return;
    if (typeof url === 'string') {
      openOffer(adapter.homeUrl, url, settings.openOffersInBrowser, {
        browser: (target) => void shell.openExternal(target),
        window: (target) => void openStoreWindow(adapter, target),
      });
      return;
    }
    // A store the user added whose reading no longer fits its page goes straight to teaching it again.
    if (registry.recipe(adapter.id) && readingInDoubt(lastStatus.get(adapter.id))) {
      openTeachWindow(teachDeps, { kind: 'reteach', id: adapter.id });
      return;
    }
    const status = lastStatus.get(adapter.id)?.kind;
    const searchWindow = searchWindows.get(adapter.id);
    if (status === 'challenge' && searchWindow && !searchWindow.isDestroyed()) {
      revealSearchWindow(adapter, searchWindow);
    } else if (status === 'login') {
      openLoginPage(adapter);
    } else {
      openStoreWindow(adapter);
    }
  });

  handle(CHANNELS.loginStore, (storeId: unknown) => {
    const adapter = typeof storeId === 'string' ? registry.find(storeId) : undefined;
    if (adapter) openLoginPage(adapter);
  });

  // Only stores with a recipe (the user's or a supported one) can be taught again; built-in ones are ignored.
  const ownStoreId = (storeId: unknown): string | undefined =>
    typeof storeId === 'string' && registry.recipe(storeId) ? storeId : undefined;

  handle(CHANNELS.addStore, () => openTeachWindow(teachDeps, { kind: 'new' }));
  handle(CHANNELS.reteachStore, (storeId: unknown) => {
    const id = ownStoreId(storeId);
    if (id) openTeachWindow(teachDeps, { kind: 'reteach', id });
  });
  handle(CHANNELS.removeStore, (storeId: unknown) =>
    removeStore(
      {
        nameOf: (id) => registry.recipe(id)?.name,
        source: (id) => registry.source(id),
        confirm: async (question, confirmLabel) => {
          const { response } = await dialog.showMessageBox(mainWindow, {
            type: 'question',
            buttons: [confirmLabel, 'Anuluj'],
            defaultId: 1,
            cancelId: 1,
            message: question,
          });
          return response === 0;
        },
        cancelSearch: (id) => session.cancel(id),
        closeWindows: (id) => void closeStorePages(id).catch(() => undefined),
        forgetStatus: (id) => lastStatus.delete(id),
        remove: (id) => registry.remove(id),
        dropFromEnabled: (id) => {
          const next = dropStore(settings, id);
          if (next !== settings) settings = saveSettings(next);
        },
        clearSession: cleaner.clear,
        goingAway,
        tellNotCleared: () => void tellNotCleared(mainWindow),
        tellNotRemoved: (name) =>
          void dialog.showMessageBox(mainWindow, {
            type: 'warning',
            buttons: ['OK'],
            message: `Nie udało się zapisać listy hurtowni, więc ${name} na niej zostaje. Sprawdź, czy na dysku jest wolne miejsce, i spróbuj jeszcze raz.`,
          }),
      },
      storeId,
    ),
  );

  handle(CHANNELS.countDiagnostics, () => countDiagnostics());
  handle(CHANNELS.clearDiagnostics, () => clearDiagnostics());
  handle(CHANNELS.lastDiagnostics, () => lastDiagnostics());
  handle(CHANNELS.sendReport, (report) => sendReport(report));

  return { getSettings: () => settings, search: session };
}

/** Lets the window follow and steer the program's own update; the installed program also looks for one by itself. */
export function startUpdates(mainWindow: BrowserWindow, source: UpdateSource): Updates {
  const updates = createUpdates(source, (state) => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send(CHANNELS.updateState, state);
  });
  const handle = handleFor(mainWindow);
  handle(CHANNELS.getAppInfo, () => ({ version: app.getVersion(), update: updates.state() }));
  handle(CHANNELS.checkUpdates, () => updates.check(true));
  handle(CHANNELS.restartToUpdate, () => updates.restart());
  handle(CHANNELS.openRelease, () => {
    const url = releaseUrl(updates.state());
    if (url) void shell.openExternal(url);
  });
  if (app.isPackaged) {
    void updates.check(false);
    setInterval(() => void updates.check(false), UPDATE_CHECK_MS);
  }
  return updates;
}
