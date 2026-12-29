import { app, BrowserWindow, dialog, ipcMain, session, shell } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adapters } from '../adapters';
import { createStoreRegistry, sanitizeSupported, type StoreRegistry } from '../core/recipeStore';
import { readingInDoubt } from '../core/runner';
import { storeInfos } from '../core/storeInfo';
import { createThumbRegistry, withThumbnails } from '../core/thumbnails';
import { createUpdates, releaseUrl, type Updates, type UpdateSource } from '../core/updates';
import { createUsageReporter } from '../core/usageReporter';
import { CHANNELS, type StoreInfo } from '../shared/api';
import { dropStore, enableStore, sanitizeSettings } from '../shared/settings';
import type { Settings, StoreStatus } from '../shared/types';
import { supportedRaw } from '../stores/supported';
import { runCapture } from './capture';
import { clearDiagnostics, countDiagnostics, dropOldLogLines, logTimeout } from './diagnostics';
import { parseHtml, setPageLangResolver, withCookieTools } from './electronDriver';
import { encryptSavedCookies, saveCookiesAgain } from './encryptCookies';
import { runOnboard } from './onboardRun';
import { openOffer } from './openOffer';
import { closeStorePages, createProgramCleaner } from './programCleaner';
import { quitWhenClosed } from './quitWhenClosed';
import { removeStore } from './removeStore';
import { createSearchSession, type SearchSession } from './searchSession';
import { prepareSecurityCheck, runSecurityCheck } from './securityCheck';
import './securityScenarios';
import './securityWizard';
import { isSelector, loadLexicon, loadRecipes, loadSettings, resetLexicon, saveLexicon, saveRecipes, saveSettings } from './settings';
import { runSmoke } from './smoke';
import type { StoreCleaner } from './storeCleaner';
import { createSearchDriver, goingAway, onStoreWindowLeft, openLoginPage, openStoreWindow, revealSearchWindow, tellNotCleared } from './storeWindows';
import { openTeachWindow } from './teachWindow';
import { registerThumbScheme, serveThumbnails } from './thumbnails';
import { UPDATE_KEYS } from './updateKeys';
import { configureUpdater, noUpdates } from './updater';
import { loadReported, saveReported, sendUsage } from './usage';

const USAGE_CHECK_MS = 10 * 60_000;
const UPDATE_CHECK_MS = 4 * 60 * 60_000;

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: 'GSMRadar',
    webPreferences: {
      preload: join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
  return win;
}

/** Answers the window's requests; returns how to read the settings as they are now, and the searches. */
function registerIpc(
  mainWindow: BrowserWindow,
  registry: StoreRegistry,
  cleaner: StoreCleaner,
  opts: { smoke: boolean },
): { getSettings: () => Settings; search: SearchSession } {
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

  ipcMain.handle(CHANNELS.search, (_e, query: unknown) => {
    const q = typeof query === 'string' ? query.trim() : '';
    return q === '' ? 0 : session.search(q);
  });
  ipcMain.handle(CHANNELS.getStores, (): StoreInfo[] => storeInfos(registry));
  ipcMain.handle(CHANNELS.getSettings, () => settings);
  ipcMain.handle(CHANNELS.setSettings, (_e, next: unknown) => {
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
  ipcMain.handle(CHANNELS.getLexicon, () => loadLexicon());
  ipcMain.handle(CHANNELS.setLexicon, (_e, l: unknown) => saveLexicon(l));
  ipcMain.handle(CHANNELS.resetLexicon, () => resetLexicon());
  ipcMain.handle(CHANNELS.clearSession, (_e, storeId: unknown) =>
    typeof storeId === 'string' && registry.find(storeId) ? cleaner.clear(storeId) : false,
  );
  ipcMain.handle(CHANNELS.openStore, (_e, storeId: unknown, url: unknown) => {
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

  ipcMain.handle(CHANNELS.loginStore, (_e, storeId: unknown) => {
    const adapter = typeof storeId === 'string' ? registry.find(storeId) : undefined;
    if (adapter) openLoginPage(adapter);
  });

  // Only stores with a recipe (the user's or a supported one) can be taught again; built-in ones are ignored.
  const ownStoreId = (storeId: unknown): string | undefined =>
    typeof storeId === 'string' && registry.recipe(storeId) ? storeId : undefined;

  ipcMain.handle(CHANNELS.addStore, () => openTeachWindow(teachDeps, { kind: 'new' }));
  ipcMain.handle(CHANNELS.reteachStore, (_e, storeId: unknown) => {
    const id = ownStoreId(storeId);
    if (id) openTeachWindow(teachDeps, { kind: 'reteach', id });
  });
  ipcMain.handle(CHANNELS.removeStore, (_e, storeId: unknown) =>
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
      },
      storeId,
    ),
  );

  ipcMain.handle(CHANNELS.countDiagnostics, () => countDiagnostics());
  ipcMain.handle(CHANNELS.clearDiagnostics, () => clearDiagnostics());

  return { getSettings: () => settings, search: session };
}

/** Lets the window follow and steer the program's own update; the installed program also looks for one by itself. */
function startUpdates(mainWindow: BrowserWindow, source: UpdateSource): Updates {
  const updates = createUpdates(source, (state) => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send(CHANNELS.updateState, state);
  });
  ipcMain.handle(CHANNELS.getAppInfo, () => ({ version: app.getVersion(), update: updates.state() }));
  ipcMain.handle(CHANNELS.checkUpdates, () => updates.check(true));
  ipcMain.handle(CHANNELS.restartToUpdate, () => updates.restart());
  ipcMain.handle(CHANNELS.openRelease, () => {
    const url = releaseUrl(updates.state());
    if (url) void shell.openExternal(url);
  });
  if (app.isPackaged) {
    void updates.check(false);
    setInterval(() => void updates.check(false), UPDATE_CHECK_MS);
  }
  return updates;
}

/** Tells the counter about each new day, week and month, as long as the user was told about it and did not switch it off. */
function startUsageReports(getSettings: () => Settings): void {
  const reporter = createUsageReporter({
    now: () => new Date(),
    load: loadReported,
    save: saveReported,
    send: (kinds) => sendUsage(kinds),
    allowed: () => getSettings().countUse && getSettings().countNoticeSeen,
  });
  void reporter.check();
  // With no new period this only compares dates.
  setInterval(() => void reporter.check(), USAGE_CHECK_MS);
}

async function main(): Promise<void> {
  // Developer modes exist only when run from the project, never in the installed program.
  const devArg = (flag: string): number => (app.isPackaged ? -1 : process.argv.indexOf(flag));
  const captureAt = devArg('--capture');
  const smokeAt = devArg('--smoke');
  const onboardAt = devArg('--onboard');
  const checkAt = devArg('--security-check');

  // Its throw-away profile must be set before the app is ready, and no other one is ever touched.
  if (checkAt !== -1) {
    const args = process.argv.slice(checkAt + 1);
    if (!prepareSecurityCheck(args)) {
      console.error('użycie: npm run check:electron [-- scenariusz…]');
      app.exit(2);
      return;
    }
    app.exit(await runSecurityCheck(args));
    return;
  }

  // Run from the project, Electron does not encrypt cookies and wipes any encrypted ones it finds, so it must
  // never open the installed program's profile.
  if (!app.isPackaged) {
    const profile = `${app.getPath('userData')}-dev`;
    app.setPath('userData', profile);
    app.setPath('sessionData', profile);
  }

  // Onboarding runs beside the user's own copy in a throw-away profile: it never sees their stores, settings
  // or sessions. The path must be set before the app is ready.
  let removeProfile = (): void => undefined;
  if (onboardAt !== -1) {
    const profile = mkdtempSync(join(tmpdir(), 'wycena-onboard-'));
    app.setPath('userData', profile);
    app.setPath('sessionData', profile);
    removeProfile = () => {
      try {
        rmSync(profile, { recursive: true, force: true });
      } catch {
        // Chromium holds files there until this process ends: a detached shell removes the folder after it.
      }
      if (!existsSync(profile)) return;
      const [shell, args] =
        process.platform === 'win32'
          ? ['cmd.exe', ['/d', '/s', '/c', `"ping -n 6 127.0.0.1 >nul & rmdir /s /q "${profile}""`]]
          : ['sh', ['-c', `sleep 5; rm -rf '${profile}'`]];
      spawn(shell, args, { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref();
    };
  }

  // Two copies would share the same store sessions; a second launch just brings the first forward.
  if (captureAt === -1 && smokeAt === -1 && onboardAt === -1 && !app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }

  registerThumbScheme();
  // Packaged windows inherit the icon embedded in GSMRadar.exe.
  if (!app.isPackaged && process.platform === 'win32') {
    const icon = join(app.getAppPath(), 'resources/icon.ico');
    app.on('browser-window-created', (_, window) => window.setIcon(icon));
  }
  await app.whenReady();

  if (onboardAt !== -1) {
    let code = 1;
    try {
      code = await runOnboard(process.argv.slice(onboardAt + 1));
    } catch (e) {
      console.error(e);
    }
    removeProfile();
    app.exit(code);
    return;
  }

  if (captureAt !== -1) {
    const [storeId, query, outFile] = process.argv.slice(captureAt + 1);
    if (!storeId || query === undefined || !outFile) {
      console.error('użycie: --capture <id-hurtowni|adres-bez-https> <fraza> <plik>');
      app.exit(2);
      return;
    }
    try {
      await runCapture(storeId, query, outFile);
      app.exit(0);
    } catch (e) {
      console.error(e);
      app.exit(1);
    }
    return;
  }

  if (smokeAt === -1) dropOldLogLines();

  // The smoke check runs on the built-in stores only, whatever the user has added.
  const registry =
    smokeAt !== -1
      ? createStoreRegistry({ builtIn: adapters, load: () => [], save: () => {} })
      : createStoreRegistry({ builtIn: adapters, supported: sanitizeSupported(supportedRaw, isSelector), load: loadRecipes, save: saveRecipes, isSelector });

  setPageLangResolver((storeId) => registry.find(storeId)?.pageLang);

  // Development only: our pages come from the dev server through this session's disk cache. A damaged entry
  // there (left by an unclean exit) fails one script silently and leaves the page blank, so start without it.
  // The installed program reads its pages from files and never uses this cache for them.
  if (process.env['ELECTRON_RENDERER_URL']) await session.defaultSession.clearCache().catch(() => undefined);

  let search: SearchSession | undefined;
  const cleaner = createProgramCleaner((id, reason) => search?.cancel(id, reason));
  // The smoke check may run beside another copy of the program, which still uses those sessions.
  if (smokeAt === -1) cleaner.finishPending();

  // Before the window exists, so that no store page uses these sessions yet. What is to be removed is not opened again.
  if (app.isPackaged) {
    await encryptSavedCookies(app.getPath('userData'), async (id) => {
      if (!cleaner.busy(id)) await withCookieTools(id, saveCookiesAgain);
    });
  }

  // Loaded before the window exists: once it does, its requests must find their handlers at once.
  // Required, not imported: Electron's import() of this package does not see its lazily defined `autoUpdater`.
  const updateSource = app.isPackaged
    ? configureUpdater((createRequire(__filename)('electron-updater') as typeof import('electron-updater')).autoUpdater, UPDATE_KEYS)
    : noUpdates();

  const mainWindow = createMainWindow();
  const ipc = registerIpc(mainWindow, registry, cleaner, { smoke: smokeAt !== -1 });
  search = ipc.search;
  const updates = startUpdates(mainWindow, updateSource);

  if (smokeAt !== -1) {
    const [query, screenshot] = process.argv.slice(smokeAt + 1);
    await runSmoke(mainWindow, query ?? 'lcd iphone 13', screenshot ?? 'smoke.png');
    app.exit(0);
    return;
  }
  app.on('second-instance', () => {
    // The window is gone while a ready update is being started.
    if (mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  quitWhenClosed(app, mainWindow, updates);

  if (app.isPackaged) startUsageReports(ipc.getSettings);
}

void main();
