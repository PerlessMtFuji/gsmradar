import { BrowserWindow, dialog, Menu } from 'electron';
import type { StoreAdapter } from '../core/adapter';
import { notSaved, saveForDiagnostics } from './diagnostics';
import { createElectronDriver, prepareStoreSession, storePartition } from './electronDriver';
import { approvedOrigins, guardOf, guardStoreWindow, showAddress } from './navGuard';
import { MSG_CLEARING, MSG_SESSION_BUSY, type StoreCleaner } from './storeCleaner';

const MSG_CLEARED =
  'Wyczyszczono logowanie w programie. Na serwerze hurtowni sesja może trwać, dopóki nie wygaśnie. Żeby zakończyć ją od razu, użyj „Wyloguj” na stronie hurtowni.';
const MSG_NOT_CLEARED = 'Nie udało się wyczyścić wszystkiego. Program dokończy to przy następnym uruchomieniu.';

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

/** Options every window the user sees gets on top of the usual ones. */
let windowOptions: Electron.BaseWindowConstructorOptions = {};

/** The same options, for the main window and the wizard's. */
export const storeWindowOptions = (): Electron.BaseWindowConstructorOptions => windowOptions;

/** Lets the security check keep the windows off the user's screen. */
export function setStoreWindowOptions(options: Electron.BaseWindowConstructorOptions): void {
  windowOptions = options;
}

let cleaner: Pick<StoreCleaner, 'busy' | 'clearing' | 'clear'> = { busy: () => false, clearing: () => false, clear: async () => false };

/** Sets what clears the sessions; nothing opens in one that is busy. */
export function setStoreCleaner(next: typeof cleaner): void {
  cleaner = next;
}

/** Everything the program and the store's pages keep in the session, and the user's consents to other sites. Its pages must be gone. */
export async function wipeStoreSession(storeId: string): Promise<void> {
  const ses = prepareStoreSession(storeId);
  approvedOrigins(storeId).clear();
  await ses.closeAllConnections();
  await ses.clearStorageData();
  await ses.clearAuthCache();
  await ses.clearCache();
  await ses.cookies.flushStore();
}

/** Closes every window with a page in the store's session, hidden ones too; resolves once those pages are gone. */
export async function closeStoreWindows(storeId: string): Promise<void> {
  const ses = prepareStoreSession(storeId);
  const open = BrowserWindow.getAllWindows().filter((win) => win.webContents.session === ses);
  await Promise.all(
    open.map((win) => {
      const wc = win.webContents;
      const gone = new Promise<void>((resolve) => wc.once('destroyed', () => resolve()));
      win.destroy();
      return gone;
    }),
  );
}

/** Why nothing opens in the store's busy session: a restart is needed only when the clearing has failed. */
const busyMessage = (storeId: string): string => (cleaner.clearing(storeId) ? MSG_CLEARING : MSG_SESSION_BUSY);

/** A hidden page for a search; throws, with words for the user, while the store's session waits to be cleared. */
export function createSearchDriver(store: StoreAdapter): ReturnType<typeof createElectronDriver> {
  if (cleaner.busy(store.id)) throw new Error(busyMessage(store.id));
  return createElectronDriver(store);
}

async function tell(type: 'info' | 'warning', message: string, win?: BrowserWindow | null): Promise<void> {
  const options = { type, buttons: ['OK'], defaultId: 0, cancelId: 0, message };
  await (win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options)).catch(() => undefined);
}

let tellingBusy = false;

/** Whether the store's session waits to be cleared, so nothing may open in it; the user is told why, by one message at a time. */
export function refusedAsBusy(store: { id: string; name: string }): boolean {
  if (!cleaner.busy(store.id)) return false;
  if (!tellingBusy) {
    tellingBusy = true;
    void tell('info', `${store.name}: ${busyMessage(store.id)}`).finally(() => (tellingBusy = false));
  }
  return true;
}

/** Stores being removed from the list. */
const removing = new Set<string>();

/** Says that a store is being removed, or no longer is: clearing its session from the menu then opens no new window. */
export function goingAway(storeId: string, going: boolean): void {
  if (going) removing.add(storeId);
  else removing.delete(storeId);
}

/** Tells the user that a session is not clean yet. */
export const tellNotCleared = (win?: BrowserWindow): Promise<void> => tell('warning', MSG_NOT_CLEARED, win);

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
  // Gone meanwhile: the store may have been removed.
  if (response !== 0 || win.isDestroyed()) return;
  // This closes `win` too; a new window takes its place.
  const cleared = await cleaner.clear(a.id);
  // Removed meanwhile, which waited for the same clearing: it says itself how that ended.
  if (removing.has(a.id)) return;
  if (cleared) await tell('info', MSG_CLEARED, openStoreWindow(a));
  else await tellNotCleared();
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
    { label: 'Zapisz stronę do diagnostyki', click: () => void saveForDiagnostics(win, a.id, wc).catch(notSaved) },
    { label: 'Wyczyść sesję', click: () => void confirmAndClear(a, win) },
  ]);
}

/**
 * The store's own visible browser window, sharing the session the searches use.
 * The user logs in here; the program never reads what is typed into the page. Null while the session waits to be cleared.
 */
export function openStoreWindow(a: StoreAdapter, url?: string): BrowserWindow | null {
  if (refusedAsBusy(a)) return null;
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
  if (open && !open.isDestroyed() && atLogin.has(open)) {
    openStoreWindow(a);
    return;
  }
  const win = openStoreWindow(a, a.loginUrl);
  if (win) atLogin.add(win);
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
