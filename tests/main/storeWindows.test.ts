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

const { onStoreWindowLeft, openLoginPage, openStoreWindow, revealSearchWindow } = await import('../../src/main/storeWindows');

let count = 0;
let store: StoreAdapter;
const left = vi.fn<Listener>();
const newest = () => fake.FakeWindow.all.at(-1)!;
const { homeUrl, loginUrl, product } = { homeUrl: 'https://a.test/', loginUrl: 'https://a.test/login', product: 'https://a.test/p/1' };

beforeEach(() => {
  // Open windows are remembered by store: every test has its own.
  store = { id: `s${++count}`, name: 'A', homeUrl, loginUrl } as StoreAdapter;
  left.mockClear();
  onStoreWindowLeft(left);
});

describe("leaving a store's own window", () => {
  it('is reported when the window loses focus and when it closes, however it was opened', () => {
    openLoginPage(store);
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

describe('openLoginPage', () => {
  it('only brings the window forward when it is at the login page already', () => {
    openLoginPage(store);
    openLoginPage(store);
    expect(newest().loaded).toEqual([loginUrl]);
    expect(newest().focused).toBe(1);
  });

  it('takes a window opened elsewhere to the login page, also after a product page', () => {
    openStoreWindow(store);
    openLoginPage(store);
    openStoreWindow(store, product);
    openLoginPage(store);
    expect(newest().loaded).toEqual([homeUrl, loginUrl, product, loginUrl]);
  });

  it('keeps the login page when the window is only brought forward', () => {
    openLoginPage(store);
    openStoreWindow(store);
    openLoginPage(store);
    expect(newest().loaded).toEqual([loginUrl]);
  });

  it('opens the login page anew once the window was closed', () => {
    openLoginPage(store);
    const first = newest();
    first.close();
    openLoginPage(store);
    expect(newest()).not.toBe(first);
    expect(newest().loaded).toEqual([loginUrl]);
  });

  it('tries again when the page did not load', () => {
    openLoginPage(store);
    // A redirect cancels the first load (-3), and a frame in the page is not the page.
    newest().webContents.emit('did-fail-load', {}, -3, '', loginUrl, true);
    newest().webContents.emit('did-fail-load', {}, -105, '', loginUrl, false);
    openLoginPage(store);
    expect(newest().loaded).toEqual([loginUrl]);
    newest().webContents.emit('did-fail-load', {}, -105, '', loginUrl, true);
    openLoginPage(store);
    expect(newest().loaded).toEqual([loginUrl, loginUrl]);
  });
});
