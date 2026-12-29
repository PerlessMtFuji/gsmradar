// Starts the whole main process on a made-up Electron, to see that its parts are connected.
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
const windows: EventEmitter[] = [];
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

class BrowserWindow extends EventEmitter {
  webContents = Object.assign(new EventEmitter(), { send: vi.fn() });
  constructor() {
    super();
    windows.push(this);
  }
  setMenuBarVisibility(): void {}
  isDestroyed = (): boolean => false;
  loadFile = async (): Promise<void> => undefined;
  loadURL = async (): Promise<void> => undefined;
}

vi.mock('electron', () => ({
  app,
  BrowserWindow,
  ipcMain: { handle: (channel: string, handler: Handler) => void handlers.set(channel, handler), removeHandler: vi.fn() },
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  session: { defaultSession: { clearCache: async () => undefined, protocol: { handle: vi.fn() } }, fromPartition: vi.fn() },
  shell: { openExternal },
  dialog: {},
  Menu: {},
  BaseWindow: class {},
  WebContentsView: class {},
}));
vi.mock('../../src/main/storeWindows', async (original) => ({ ...(await original<object>()), openStoreWindow }));

const store = adapters[0]!;
const ask = (channel: string, ...args: unknown[]): unknown => handlers.get(channel)!({}, ...args);

const diagnostics = join(folder, 'documents', 'GSMRadar', 'diagnostyka');

beforeAll(async () => {
  mkdirSync(diagnostics, { recursive: true });
  writeFileSync(join(diagnostics, 'przekroczenia-czasu.log'), 'gsmok | wysłano: https://gsmok.pl/?q=lcd\n');
  await import('../../src/main/main');
  await vi.waitFor(() => expect(handlers.has(CHANNELS.openRelease)).toBe(true), 10_000);
}, 30_000);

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

it('starts without the phrases an older version logged, and lets the window count and remove what is left', () => {
  expect(existsSync(join(diagnostics, 'przekroczenia-czasu.log'))).toBe(false);
  writeFileSync(join(diagnostics, 'gsmok-20261126-090507.html'), 'x');
  expect([ask(CHANNELS.countDiagnostics), ask(CHANNELS.clearDiagnostics), ask(CHANNELS.countDiagnostics)]).toEqual([1, 1, 0]);
});

it('ends the program when the main window closes, and not before', async () => {
  expect(windows).toHaveLength(1);
  expect(app.quit).not.toHaveBeenCalled();
  windows[0]!.emit('closed');
  await vi.waitFor(() => expect(app.quit).toHaveBeenCalledTimes(1));
});
