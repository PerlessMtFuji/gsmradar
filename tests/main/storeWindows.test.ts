import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreAdapter } from '../../src/core/adapter';

type Listener = (...args: unknown[]) => void;

const fake = vi.hoisted(() => {
  class Emitter {
    private listeners = new Map<string, ((...args: unknown[]) => void)[]>();
    on(event: string, cb: (...args: unknown[]) => void): void {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), cb]);
    }
    emit(event: string, ...args: unknown[]): void {
      for (const cb of this.listeners.get(event) ?? []) cb(...args);
    }
  }
  class FakeWindow extends Emitter {
    static all: FakeWindow[] = [];
    loaded: string[] = [];
    focused = 0;
    destroyed = false;
    webContents = Object.assign(new Emitter(), { setWindowOpenHandler: (): void => undefined });
    constructor() {
      super();
      FakeWindow.all.push(this);
    }
    loadURL(url: string): Promise<void> {
      this.loaded.push(url);
      return Promise.resolve();
    }
    focus(): void {
      this.focused += 1;
    }
    close(): void {
      this.destroyed = true;
      this.emit('closed');
    }
    destroy(): void {
      this.close();
    }
    isDestroyed = (): boolean => this.destroyed;
    isMinimized = (): boolean => false;
    setMenu(): void {}
    setTitle(): void {}
    show(): void {}
  }
  return { FakeWindow };
});

vi.mock('electron', () => ({
  app: {},
  dialog: {},
  shell: {},
  Menu: { buildFromTemplate: () => ({}) },
  BrowserWindow: fake.FakeWindow,
  session: {
    fromPartition: () => ({
      getUserAgent: () => '',
      setUserAgent() {},
      setPermissionRequestHandler() {},
      setPermissionCheckHandler() {},
      on() {},
    }),
  },
}));

const { onStoreWindowLeft, openStoreWindow, revealSearchWindow } = await import('../../src/main/storeWindows');

let count = 0;
let store: StoreAdapter;
const left = vi.fn<Listener>();
const newest = () => fake.FakeWindow.all.at(-1)!;
const homeUrl = 'https://a.test/';
const loginUrl = 'https://a.test/login';
const product = 'https://a.test/p/1';

beforeEach(() => {
  // Open windows are remembered by store: every test has its own.
  store = { id: `s${++count}`, name: 'A', homeUrl, loginUrl } as StoreAdapter;
  left.mockClear();
  onStoreWindowLeft(left);
});

describe("leaving a store's own window", () => {
  it('is reported when the window loses focus and when it closes, however it was opened', () => {
    openStoreWindow(store, loginUrl);
    expect(left).not.toHaveBeenCalled();
    newest().emit('blur');
    expect(left).toHaveBeenCalledTimes(1);
    openStoreWindow(store, product);
    newest().emit('blur');
    expect(left).toHaveBeenCalledTimes(2);
    newest().close();
    expect(left).toHaveBeenCalledTimes(3);
  });

  it('is reported for a search page shown to the user, not before', () => {
    const page = new fake.FakeWindow();
    page.emit('blur');
    expect(left).not.toHaveBeenCalled();
    revealSearchWindow(store, page as unknown as Electron.BrowserWindow);
    revealSearchWindow(store, page as unknown as Electron.BrowserWindow);
    page.emit('blur');
    expect(left).toHaveBeenCalledTimes(1);
  });
});
