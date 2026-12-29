import { app, BrowserWindow, dialog, Menu, shell } from 'electron';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StoreAdapter } from '../core/adapter';
import { diagnosticsPath, timeoutLogLine } from '../core/diagnostics';
import type { TimeoutReport } from '../core/runner';
import { prepareStoreSession, storePartition } from './electronDriver';
import { guardOf, guardStoreWindow, showAddress } from './navGuard';

const windows = new Map<string, BrowserWindow>();

/** Windows that openLoginPage took to the login page and the program has not taken elsewhere since. */
const atLogin = new WeakSet<BrowserWindow>();

let storeWindowLeft: () => void = () => undefined;

/** Sets what to do when the user leaves a store's window (it loses focus or closes): they may have logged in there. */
export function onStoreWindowLeft(handler: () => void): void {
  storeWindowLeft = handler;
}

const reporting = new WeakSet<BrowserWindow>();

function reportLeaving(win: BrowserWindow): void {
  reporting.add(win);
  win.on('blur', () => storeWindowLeft());
  win.on('closed', () => storeWindowLeft());
}

/** Options every store's own window gets on top of the usual ones. */
let windowOptions: Electron.BaseWindowConstructorOptions = {};

/** The same options, for the wizard's window. */
export const storeWindowOptions = (): Electron.BaseWindowConstructorOptions => windowOptions;

/** Lets the security check keep the windows off the user's screen. */
export function setStoreWindowOptions(options: Electron.BaseWindowConstructorOptions): void {
  windowOptions = options;
}

/** Kept outside AppData on purpose: both the user and the adapter author must find these files. */
export const diagnosticsDir = (): string => join(app.getPath('documents'), 'GSMRadar', 'diagnostyka');

/** Saves the page shown in `wc` to the diagnostics folder and shows the file. */
export async function saveForDiagnostics(storeId: string, wc: Electron.WebContents): Promise<void> {
  const html: string = await wc.executeJavaScript('document.documentElement.outerHTML');
  const dir = diagnosticsDir();
  mkdirSync(dir, { recursive: true });
  const file = diagnosticsPath(dir, storeId, new Date());
  writeFileSync(file, html, 'utf8');
  shell.showItemInFolder(file);
}

/** Adds a search that ran out of time to `przekroczenia-czasu.log` in the diagnostics folder. */
export function logTimeout(r: TimeoutReport): void {
  const dir = diagnosticsDir();
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, 'przekroczenia-czasu.log'), timeoutLogLine(r, new Date()), 'utf8');
}

export async function clearStoreSession(storeId: string): Promise<void> {
  const ses = prepareStoreSession(storeId);
  await ses.clearStorageData();
  await ses.clearCache();
}

/** Takes a store's window to an address, as far as its guard lets it. */
function go(win: BrowserWindow, url: string): void {
  void guardOf(win)
    ?.open(url)
    .then((opened) => {
      // A login page that did not open is worth another try.
      if (!opened) atLogin.delete(win);
    });
}

async function confirmAndClear(a: StoreAdapter, win: BrowserWindow): Promise<void> {
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: ['Wyczyść sesję', 'Anuluj'],
    defaultId: 1,
    cancelId: 1,
    message: `Wyczyścić sesję ${a.name}?`,
    detail: 'Zostaniesz wylogowany z tej hurtowni w programie. Konto w hurtowni pozostaje bez zmian.',
  });
  if (response !== 0) return;
  await clearStoreSession(a.id);
  if (win.isDestroyed()) return;
  atLogin.delete(win);
  go(win, a.homeUrl);
}

function storeMenu(a: StoreAdapter, win: BrowserWindow): Menu {
  const wc = win.webContents;
  const back = (): void => {
    guardOf(win)?.mayAskAgain();
    wc.navigationHistory.goBack();
  };
  const refresh = (): void => {
    if (!/^https:/.test(wc.getURL())) return go(win, a.homeUrl);
    guardOf(win)?.mayAskAgain();
    wc.reload();
  };
  return Menu.buildFromTemplate([
    { label: 'Wstecz', click: back },
    { label: 'Odśwież', accelerator: 'F5', click: refresh },
    { label: 'Strona logowania', click: () => go(win, a.loginUrl) },
    { label: 'Zapisz stronę do diagnostyki', click: () => void saveForDiagnostics(a.id, win.webContents) },
    { label: 'Wyczyść sesję', click: () => void confirmAndClear(a, win) },
  ]);
}

/**
 * The store's own visible browser window, sharing the session the searches use.
 * The user logs in here; the program never reads what is typed into the page.
 */
export function openStoreWindow(a: StoreAdapter, url?: string): BrowserWindow {
  let win = windows.get(a.id);
  if (!win || win.isDestroyed()) {
    prepareStoreSession(a.id);
    win = new BrowserWindow({
      width: 1280,
      height: 900,
      title: a.name,
      ...windowOptions,
      webPreferences: { partition: storePartition(a.id), sandbox: true },
    });
    const created = win;
    guardStoreWindow(created, a);
    showAddress(created, created.webContents, a.name);
    created.setMenu(storeMenu(a, created));
    created.on('closed', () => windows.delete(a.id));
    reportLeaving(created);
    // A login page that did not load is worth another try; -3 is only a redirect cancelling the first address.
    created.webContents.on('did-fail-load', (_e, code, _description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) atLogin.delete(created);
    });
    windows.set(a.id, created);
    go(created, url ?? a.homeUrl);
  } else {
    if (url) {
      atLogin.delete(win);
      go(win, url);
    }
    if (win.isMinimized()) win.restore();
    win.focus();
  }
  return win;
}

/** The store's own window on its login page. Already taken there, it only comes forward: a reload would lose what was typed. */
export function openLoginPage(a: StoreAdapter): void {
  const open = windows.get(a.id);
  if (open && !open.isDestroyed() && atLogin.has(open)) openStoreWindow(a);
  else atLogin.add(openStoreWindow(a, a.loginUrl));
}

/** Closes the store's own window, if open (the store is being removed). */
export function closeStoreWindow(storeId: string): void {
  const win = windows.get(storeId);
  windows.delete(storeId);
  if (win && !win.isDestroyed()) win.destroy();
}

/** Turns a hidden search page into a window the user can act in (to pass a bot check). */
export function revealSearchWindow(a: StoreAdapter, win: BrowserWindow): void {
  // A search page can be shown to the user more than once.
  if (!reporting.has(win)) {
    showAddress(win, win.webContents, `${a.name} — weryfikacja`);
    reportLeaving(win);
  }
  win.setMenu(storeMenu(a, win));
  win.show();
  win.focus();
}
