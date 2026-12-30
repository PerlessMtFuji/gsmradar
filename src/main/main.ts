import { app, session } from 'electron';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { adapters } from '../adapters';
import { createStoreRegistry, sanitizeSupported } from '../core/recipeStore';
import { createUsageReporter } from '../core/usageReporter';
import type { Settings } from '../shared/types';
import { supportedRaw } from '../stores/supported';
import { RENDERER, registerSchemes, serveAppPages } from './appPages';
import { runCapture } from './capture';
import { refuseDebugging } from './debugPort';
import { askAboutOldPages, dropOldLogLines } from './diagnostics';
import { setPageLangResolver } from './electronDriver';
import { createMainWindow, registerIpc, startUpdates } from './mainWindow';
import { runOnboard } from './onboardRun';
import { createProgramCleaner } from './programCleaner';
import { quitWhenClosed } from './quitWhenClosed';
import { dropSavedPages, prepareSavedSessions } from './savedSessions';
import type { SearchSession } from './searchSession';
import { prepareSecurityCheck, runSecurityCheck } from './securityCheck';
import './securityScenarios';
import './securityWizard';
import { isSelector, loadRecipes, saveRecipes } from './settings';
import { runSmoke } from './smoke';
import { UPDATE_KEYS } from './updateKeys';
import { configureUpdater, noUpdates } from './updater';
import { loadReported, saveReported, sendUsage } from './usage';
import { shortenWarnings } from './warnings';
import { keepPlace, savedPlace } from './windowPlace';

const USAGE_CHECK_MS = 10 * 60_000;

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
  shortenWarnings();
  // A program run from the project may be debugged.
  if (app.isPackaged) refuseDebugging(app.commandLine);
  // Before the app is ready, in every mode.
  registerSchemes();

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

  // Packaged windows inherit the icon embedded in GSMRadar.exe.
  if (!app.isPackaged && process.platform === 'win32') {
    const icon = join(app.getAppPath(), 'resources/icon.ico');
    app.on('browser-window-created', (_, window) => window.setIcon(icon));
  }
  await app.whenReady();
  serveAppPages(RENDERER);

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
  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) await session.defaultSession.clearCache().catch(() => undefined);

  let search: SearchSession | undefined;
  const cleaner = createProgramCleaner((id, reason) => search?.cancel(id, reason));
  // Before the window exists, so that no store page uses these sessions yet. The smoke check may run beside another copy of
  // the program, which still does.
  if (smokeAt === -1) void dropSavedPages();
  if (smokeAt === -1) await prepareSavedSessions(cleaner, (id) => registry.find(id)?.name, app.isPackaged);

  // Loaded before the window exists: once it does, its requests must find their handlers at once.
  // Required, not imported: Electron's import() of this package does not see its lazily defined `autoUpdater`.
  const updateSource = app.isPackaged
    ? configureUpdater((createRequire(__filename)('electron-updater') as typeof import('electron-updater')).autoUpdater, UPDATE_KEYS)
    : noUpdates();

  // The smoke check takes its picture in the first size.
  const place = smokeAt === -1 ? savedPlace() : null;
  const mainWindow = createMainWindow(place);
  if (smokeAt === -1) keepPlace(mainWindow, place);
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
  void askAboutOldPages(mainWindow);

  if (app.isPackaged) startUsageReports(ipc.getSettings);
}

void main();
