// Starts the whole main process on a made-up Electron, to see that its parts are connected.
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { adapters } from '../../src/adapters';
import { CHANNELS } from '../../src/shared/api';
import { DEFAULT_SETTINGS } from '../../src/shared/types';

const folder = mkdtempSync(join(tmpdir(), 'gsmradar-main-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

type Handler = (event: unknown, ...args: unknown[]) => unknown;
const handlers = new Map<string, Handler>();
const windows: BrowserWindow[] = [];
const paths = new Map<string, string>();

const app = Object.assign(new EventEmitter(), {
  isPackaged: false,
  commandLine: { appendSwitch: vi.fn() },
  getPath: (name: string) => paths.get(name) ?? join(folder, name),
  setPath: (name: string, path: string) => void paths.set(name, path),
  getAppPath: () => folder,
  getVersion: () => '0.0.0',
  requestSingleInstanceLock: () => true,
  whenReady: async () => undefined,
  quit: vi.fn(),
  exit: vi.fn(),
});
const openExternal = vi.fn(async () => undefined);
const openStoreWindow = vi.fn();
/** Questions asked so far; every one is put off. */
const questions: unknown[][] = [];
let answer = 2;
const showMessageBox = async (...args: unknown[]): Promise<object> => ({ response: questions.push(args) && answer });

/** The partitions whose data was cleared. */
const wiped: string[] = [];
/** Whether each session made so far keeps a cache on the disk. */
const cached = new Map<string, unknown>();
const fromPartition = (name: string, options?: { cache?: boolean }): object => (cached.set(name, options?.cache), {
  getUserAgent: () => '',
  setUserAgent() {},
  setPermissionRequestHandler() {},
  setPermissionCheckHandler() {},
  on() {},
  closeAllConnections: async () => undefined,
  clearStorageData: async () => void wiped.push(name),
  clearAuthCache: async () => undefined,
  clearCache: async () => undefined,
  cookies: { flushStore: async () => undefined },
});

class BrowserWindow extends EventEmitter {
  static getAllWindows = (): BrowserWindow[] => windows;
  webContents = Object.assign(new EventEmitter(), {
    send: vi.fn(),
    session: null,
    mainFrame: { url: '' },
    setWindowOpenHandler: vi.fn(),
    loadURL: async (url: string): Promise<void> => void (this.webContents.mainFrame.url = url),
  });
  constructor() {
    super();
    windows.push(this);
  }
  setMenuBarVisibility(): void {}
  getNormalBounds = (): object => ({ x: 0, y: 0, width: 1200, height: 800 });
  isDestroyed = (): boolean => false;
}

vi.mock('electron', () => ({
  app,
  BrowserWindow,
  ipcMain: { handle: (channel: string, handler: Handler) => void handlers.set(channel, handler), removeHandler: vi.fn() },
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  session: { defaultSession: { clearCache: async () => undefined, protocol: { handle: vi.fn() } }, fromPartition },
  shell: { openExternal },
  dialog: { showMessageBox },
  screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }] },
  Menu: {},
  BaseWindow: class {},
  WebContentsView: class {},
}));
vi.mock('../../src/main/storeWindows', async (original) => ({ ...(await original<object>()), openStoreWindow }));

const store = adapters[0]!;
/** A request of the page in the main window. */
const ask = (channel: string, ...args: unknown[]): unknown => {
  const sender = windows[0]!.webContents;
  return handlers.get(channel)!({ sender, senderFrame: sender.mainFrame }, ...args);
};

const diagnostics = join(folder, 'documents', 'GSMRadar', 'diagnostyka');

/** Run from the project, the program uses a profile of its own. */
const profile = join(folder, 'userData-dev');
const partition = (id: string): string => join(profile, 'Partitions', `store-${id}`);

beforeAll(async () => {
  for (const id of ['gsmok', 'u-porzucona-pl', 'magboss']) mkdirSync(join(partition(id), 'Network'), { recursive: true });
  mkdirSync(join(partition('magboss'), 'Cache', 'Cache_Data'), { recursive: true });
  writeFileSync(join(partition('magboss'), 'Cache', 'Cache_Data', 'data_3'), 'cena');
  writeFileSync(join(profile, 'pending-clears.json'), JSON.stringify(['gsmok', 7, '../store-magboss', 'u-porzucona-pl']));
  mkdirSync(diagnostics, { recursive: true });
  writeFileSync(join(diagnostics, 'przekroczenia-czasu.log'), 'gsmok | wysłano: https://gsmok.pl/?q=lcd\n');
  writeFileSync(join(diagnostics, 'gsmok-20261126-090506.html'), 'x');
  await import('../../src/main/main');
  await vi.waitFor(() => expect(handlers.has(CHANNELS.openRelease)).toBe(true), 10_000);
}, 30_000);

it('opens its own page and answers no other: not a frame in it, nor another window', () => {
  const sender = windows[0]!.webContents;
  expect(sender.mainFrame.url).toBe('app://gsmradar/index.html');
  const { url } = sender.mainFrame;
  const others = [{ sender, senderFrame: { url } }, { sender, senderFrame: null }, { sender: {}, senderFrame: { url } }];
  // Every request the window may make; the rest go the other way, and the wizard has its own.
  const { storeUpdate: _u, storesChanged: _c, updateState: _s, teachState: _t, teachSend: _w, ...requests } = CHANNELS;
  expect([...handlers.keys()].sort()).toEqual(Object.values(requests).sort());
  for (const [channel, handler] of handlers) {
    for (const event of others) expect(() => handler(event, store.id), channel).toThrow(/^odmowa$/);
  }
});

it('opens a clicked offer only when it is an address of its store, where the user wants it', () => {
  const offer = new URL('/p/1', store.homeUrl).href;
  const bad = ['https://obcy.example/p/1', 'javascript:alert(1)', 'file:///C:/x', offer.replace('https:', 'http:').replace(/(\/\/[^/]+)/, '$1.obcy.example')];
  for (const openOffersInBrowser of [true, false]) {
    ask(CHANNELS.setSettings, { ...DEFAULT_SETTINGS, openOffersInBrowser });
    for (const url of bad) ask(CHANNELS.openStore, store.id, url);
  }
  expect(openExternal).not.toHaveBeenCalled();
  expect(openStoreWindow).not.toHaveBeenCalled();

  ask(CHANNELS.openStore, store.id, offer);
  expect(openStoreWindow.mock.calls).toEqual([[store, offer]]);
  ask(CHANNELS.setSettings, { ...DEFAULT_SETTINGS, openOffersInBrowser: true });
  ask(CHANNELS.openStore, store.id, offer);
  expect(openExternal.mock.calls).toEqual([[offer]]);
  expect(openStoreWindow).toHaveBeenCalledTimes(1);
});

it('asks in its window what to do with whole pages saved by an older version', () => {
  expect(questions).toEqual([[windows[0], expect.objectContaining({ buttons: ['Usuń', 'Zostaw', 'Zapytaj później'] })]]);
  expect(existsSync(join(diagnostics, 'gsmok-20261126-090506.html'))).toBe(true);
  rmSync(join(diagnostics, 'gsmok-20261126-090506.html'));
});

it('starts without the phrases an older version logged, and lets the window count and remove what is left', () => {
  expect(existsSync(join(diagnostics, 'przekroczenia-czasu.log'))).toBe(false);
  writeFileSync(join(diagnostics, 'gsmok-20261126-090507.html'), 'x');
  expect([ask(CHANNELS.countDiagnostics), ask(CHANNELS.clearDiagnostics), ask(CHANNELS.countDiagnostics)]).toEqual([1, 1, 0]);
});

it('removes at its start the pages an older version kept, and nothing else of the session', async () => {
  await vi.waitFor(() => expect(existsSync(join(partition('magboss'), 'Cache'))).toBe(false));
  expect(existsSync(join(partition('magboss'), 'Network'))).toBe(true);
});

it('finishes at its start the clearing an earlier one did not', () => {
  expect(['gsmok', 'u-porzucona-pl', 'magboss'].map((id) => existsSync(partition(id)))).toEqual([false, false, true]);
  expect(JSON.parse(readFileSync(join(profile, 'pending-clears.json'), 'utf8'))).toEqual([]);
});

it('logs out of a store, or of all of them, once the user agrees, and of nothing it does not know', async () => {
  questions.length = 0;
  answer = 1;
  await ask(CHANNELS.logOut, store.id);
  await ask(CHANNELS.logOut, null);
  answer = 0;
  for (const id of ['obca', 7, undefined]) await ask(CHANNELS.logOut, id);
  expect(questions.map(([win, o]) => [win === windows[0], (o as { message: string }).message])).toEqual([
    [true, `Wylogować z hurtowni ${store.name}?`],
    [true, 'Wylogować ze wszystkich hurtowni?'],
  ]);
  expect(wiped).toEqual([]);

  await ask(CHANNELS.logOut, store.id);
  expect(wiped).toEqual([`persist:store-${store.id}`]);
  wiped.length = 0;
  await ask(CHANNELS.logOut, null);
  expect(wiped.sort()).toEqual((ask(CHANNELS.getStores) as { id: string }[]).map(({ id }) => `persist:store-${id}`).sort());
  // No page of a store is kept on the disk.
  expect([...new Set(cached.values())]).toEqual([false]);
});

it('ends the program when the main window closes, and not before', async () => {
  expect(windows).toHaveLength(1);
  expect(app.quit).not.toHaveBeenCalled();
  windows[0]!.emit('closed');
  await vi.waitFor(() => expect(app.quit).toHaveBeenCalledTimes(1));
});
