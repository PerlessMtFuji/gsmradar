import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StoreAdapter } from '../../src/core/adapter';

type Listener = (...args: unknown[]) => void;

const fake = vi.hoisted(() => {
  class Emitter {
    private listeners = new Map<string, ((...args: unknown[]) => void)[]>();
    on(event: string, cb: (...args: unknown[]) => void): void {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), cb]);
    }
    once = this.on;
    emit(event: string, ...args: unknown[]): void {
      for (const cb of this.listeners.get(event) ?? []) cb(...args);
    }
  }
  /** What was done to each session, by its partition. */
  const wiped: string[] = [];
  const sessions = new Map<string, object>();
  const sessionOf = (partition: string): object => {
    const step = (name: string) => async (): Promise<void> => void wiped.push(`${partition} ${name}`);
    const ses = sessions.get(partition) ?? {
      getUserAgent: () => '',
      setUserAgent() {},
      setPermissionRequestHandler() {},
      setPermissionCheckHandler() {},
      on() {},
      closeAllConnections: step('closeAllConnections'),
      clearStorageData: step('clearStorageData'),
      clearAuthCache: step('clearAuthCache'),
      clearCache: step('clearCache'),
      cookies: { flushStore: step('flushStore') },
    };
    sessions.set(partition, ses);
    return ses;
  };
  class FakeWindow extends Emitter {
    static all: FakeWindow[] = [];
    static getAllWindows = (): FakeWindow[] => FakeWindow.all.filter((w) => !w.destroyed);
    loaded: string[] = [];
    focused = 0;
    destroyed = false;
    titles: string[] = [];
    /** Set: how the next load ends. */
    failure: Error | null = null;
    webContents = Object.assign(new Emitter(), {
      session: null as unknown,
      setWindowOpenHandler: (): void => undefined,
      setAudioMuted: (): void => undefined,
      loadURL: (url: string): Promise<void> => {
        this.loaded.push(url);
        const { failure } = this;
        this.failure = null;
        return failure ? Promise.reject(failure) : Promise.resolve();
      },
      getURL: (): string => this.loaded.at(-1) ?? '',
      isDestroyed: (): boolean => this.destroyed,
      isLoadingMainFrame: (): boolean => false,
      mainFrame: { executeJavaScript: (): Promise<void> => Promise.resolve() },
    });
    /** Set: its page takes a while to go once the window is closed. */
    slow = false;
    constructor(options?: { webPreferences?: { partition?: string } }) {
      super();
      this.webContents.session = sessionOf(options?.webPreferences?.partition ?? '');
      FakeWindow.all.push(this);
    }
    focus(): void {
      this.focused += 1;
    }
    close(): void {
      this.destroyed = true;
      this.emit('closed');
      if (!this.slow) this.webContents.emit('destroyed');
    }
    destroy(): void {
      this.close();
    }
    isDestroyed = (): boolean => this.destroyed;
    isMinimized = (): boolean => false;
    isVisible = (): boolean => true;
    setMenu(): void {}
    setTitle(title: string): void {
      this.titles.push(title);
    }
    show(): void {}
  }
  return { FakeWindow, sessionOf, wiped };
});

const ask = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ response: 0 })));
interface Item {
  label: string;
  click(): void;
}
/** The menu given to the newest window. */
const menu = vi.hoisted(() => ({ items: [] as unknown[] }));
const choose = (label: string): void => (menu.items as Item[]).find((i) => i.label === label)!.click();

const saveForDiagnostics = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => undefined));
vi.mock('../../src/main/diagnostics', () => ({ saveForDiagnostics, notSaved: () => undefined }));

vi.mock('electron', () => ({
  app: {},
  dialog: { showMessageBox: ask },
  shell: {},
  BaseWindow: class {
    constructor() {
      throw new Error('no wizard may open');
    }
  },
  WebContentsView: class {},
  ipcMain: {},
  Menu: { buildFromTemplate: (items: unknown[]) => ((menu.items = items), {}) },
  BrowserWindow: fake.FakeWindow,
  session: { fromPartition: fake.sessionOf },
}));

const { closeStoreWindows, createSearchDriver, goingAway, onStoreWindowLeft, openLoginPage, openStoreWindow, revealSearchWindow, setStoreCleaner, tellNotCleared, wipeStoreSession } = await import(
  '../../src/main/storeWindows'
);
const { approvedOrigins } = await import('../../src/main/navGuard');
const { removeStore } = await import('../../src/main/removeStore');
const { createStoreCleaner } = await import('../../src/main/storeCleaner');
const { openTeachWindow } = await import('../../src/main/teachWindow');

let count = 0;
let store: StoreAdapter;
const left = vi.fn<Listener>();
const newest = () => fake.FakeWindow.all.at(-1)!;
const { homeUrl, loginUrl, product } = { homeUrl: 'https://a.test/', loginUrl: 'https://a.test/login', product: 'https://a.test/p/1' };

beforeEach(() => {
  // Open windows are remembered by store: every test has its own.
  store = { id: `s${++count}`, name: 'A', homeUrl, loginUrl } as StoreAdapter;
  left.mockClear();
  // Also forgets answers a failed test did not get to.
  ask.mockReset();
  onStoreWindowLeft(left);
  setStoreCleaner({ busy: () => false, clearing: () => false, clear: async () => true });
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

describe('the windows of a store', () => {
  /** Whether the page in `win` may go to `url`. */
  const mayGo = (win: InstanceType<typeof fake.FakeWindow>, url: string): boolean => {
    let stopped = false;
    win.webContents.emit('will-navigate', { url, isMainFrame: true, preventDefault: () => (stopped = true) });
    return !stopped;
  };

  it('stays in the store and asks about another site', () => {
    ask.mockClear();
    openStoreWindow(store);
    expect(mayGo(newest(), product)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(mayGo(newest(), 'https://obcy.test/login')).toBe(false);
    expect(ask).toHaveBeenCalledOnce();
  });

  it('has the address of the page in its title, also when it is a search page shown to the user', () => {
    openStoreWindow(store);
    newest().webContents.emit('did-navigate', {}, 'https://b2b.a.test/x');
    expect(newest().titles.at(-1)).toBe('b2b.a.test — A');

    const page = new fake.FakeWindow();
    page.loaded.push('https://a.test/challenge');
    revealSearchWindow(store, page as unknown as Electron.BrowserWindow);
    expect(page.titles.at(-1)).toBe('a.test — A — weryfikacja');
    page.webContents.emit('did-navigate', {}, 'https://konto.test/x');
    expect(page.titles.at(-1)).toBe('konto.test — A — weryfikacja');
  });

  it('never loads an address outside the store', () => {
    openStoreWindow(store, 'https://obcy.test/p/1');
    expect(newest().loaded).toEqual([]);
    openStoreWindow(store, 'http://a.test/p/1');
    expect(newest().loaded).toEqual([product]);
  });
});

describe('saving a page for diagnostics', () => {
  const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

  it('is for pages of the store only, not for a login elsewhere', async () => {
    openStoreWindow(store, product);
    const win = newest();
    saveForDiagnostics.mockClear();
    choose('Zapisz stronę do diagnostyki');
    await settled();
    expect(saveForDiagnostics.mock.calls).toEqual([[win, store.id, win.webContents]]);
    expect(ask).not.toHaveBeenCalled();

    win.loaded.push('https://konto.test/login');
    choose('Zapisz stronę do diagnostyki');
    await settled();
    expect(saveForDiagnostics).toHaveBeenCalledOnce();
    expect(ask).toHaveBeenCalledOnce();
    expect((ask.mock.calls[0]!.at(-1) as { message: string }).message).toBe('To nie jest strona tej hurtowni, więc program jej nie zapisze. Wróć na stronę hurtowni i spróbuj jeszcze raz.');
  });

  it('says nothing more when saving a page of the store fails', async () => {
    openStoreWindow(store);
    saveForDiagnostics.mockRejectedValueOnce(new Error('x'));
    choose('Zapisz stronę do diagnostyki');
    await settled();
    expect(ask).not.toHaveBeenCalled();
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

  it('tries again when the login page wanted to go elsewhere', async () => {
    openStoreWindow(store);
    const win = newest();
    win.failure = Object.assign(new Error('ERR_FAILED'), { code: 'ERR_FAILED' });
    openLoginPage(store);
    await new Promise((resolve) => setImmediate(resolve));
    openLoginPage(store);
    expect(win.loaded).toEqual([homeUrl, loginUrl, loginUrl]);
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

describe('clearing a session', () => {
  const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

  it('closes every window of the store, and is done once their pages are gone', async () => {
    const other = { ...store, id: `${store.id}-inny` };
    openStoreWindow(other);
    openStoreWindow(store);
    const own = newest();
    // A verification page of an earlier search stays with the user when the next search makes a new one.
    const searches = [createSearchDriver(store), createSearchDriver(store)].map((d) => (d as unknown as { window: InstanceType<typeof fake.FakeWindow> }).window);
    own.slow = true;
    const done = vi.fn();
    void closeStoreWindows(store.id).then(done);
    await settled();
    expect([own, ...searches].map((w) => w.destroyed)).toEqual([true, true, true]);
    expect(fake.FakeWindow.getAllWindows().some((w) => w.webContents.session === fake.sessionOf(`persist:store-${other.id}`))).toBe(true);
    expect(done).not.toHaveBeenCalled();
    own.webContents.emit('destroyed');
    await settled();
    expect(done).toHaveBeenCalled();
  });

  it('takes the logins, the consents and everything kept, in this session only', async () => {
    approvedOrigins(store.id).add('https://konto.test');
    approvedOrigins('inna').add('https://konto.test');
    fake.wiped.length = 0;
    await wipeStoreSession(store.id);
    expect(fake.wiped).toEqual(
      ['closeAllConnections', 'clearStorageData', 'clearAuthCache', 'clearCache', 'flushStore'].map((step) => `persist:store-${store.id} ${step}`),
    );
    expect([approvedOrigins(store.id).size, approvedOrigins('inna').size]).toEqual([0, 1]);
  });

  it('opens nothing of a store whose session waits to be cleared', () => {
    openStoreWindow(store);
    const { loaded, focused } = newest();
    setStoreCleaner({ busy: (id) => id === store.id, clearing: () => false, clear: async () => false });
    const count = fake.FakeWindow.all.length;
    expect(openStoreWindow(store, product)).toBeNull();
    openLoginPage(store);
    expect(() => createSearchDriver(store)).toThrow('sesja czeka na wyczyszczenie — uruchom program ponownie');
    setStoreCleaner({ busy: (id) => id === store.id, clearing: () => true, clear: async () => true });
    expect(() => createSearchDriver(store)).toThrow('trwa czyszczenie sesji — spróbuj za chwilę');
    expect([fake.FakeWindow.all.length, newest().loaded, newest().focused]).toEqual([count, loaded, focused]);
    expect(openStoreWindow({ ...store, id: `${store.id}-inny` })).not.toBeNull();
  });

  it('says why nothing opens, once however often it is asked, in the windows and in the wizard', async () => {
    let running = false;
    const cleaner = { busy: (id: string) => id === store.id, clearing: () => running, clear: async () => false, unsaved: () => [], reserve: () => true, release: () => undefined };
    setStoreCleaner(cleaner);
    let close = (): void => undefined;
    ask.mockClear();
    ask.mockImplementationOnce(() => new Promise((resolve) => (close = () => resolve({ response: 0 }))));
    const registry = { recipe: () => ({ id: store.id, name: 'A', homeUrl, loginUrl }) } as never;
    openStoreWindow(store, product);
    openLoginPage(store);
    openTeachWindow({ registry, cleaner, getSettings: () => ({}) as never }, { kind: 'reteach', id: store.id });
    expect(ask.mock.calls.map((args) => (args.at(-1) as { message: string }).message)).toEqual(['A: sesja czeka na wyczyszczenie — uruchom program ponownie']);
    close();
    await settled();
    // It does not take a restart when the clearing is only under way.
    running = true;
    openTeachWindow({ registry, cleaner, getSettings: () => ({}) as never }, { kind: 'reteach', id: store.id });
    await settled();
    openStoreWindow(store);
    expect(ask).toHaveBeenCalledTimes(3);
    expect(ask.mock.calls.slice(1).map((args) => (args.at(-1) as { message: string }).message)).toEqual(Array(2).fill('A: trwa czyszczenie sesji — spróbuj za chwilę'));
  });

  it('leaves no window of a store removed while its session was being cleared from the menu', async () => {
    let wiped = (): void => undefined;
    const cleaner = createStoreCleaner({
      readPending: () => [],
      savePending: () => undefined,
      readReserved: () => [],
      saveReserved: () => undefined,
      closeStore: closeStoreWindows,
      wipe: () => new Promise((resolve) => (wiped = resolve)),
      removeFolder: () => undefined,
    });
    setStoreCleaner(cleaner);
    openStoreWindow(store);
    choose('Wyczyść sesję');
    await settled();
    const count = fake.FakeWindow.all.length;
    let listed = true;
    const removing = removeStore(
      {
        nameOf: () => (listed ? 'A' : undefined),
        source: () => 'user',
        confirm: async () => true,
        cancelSearch: () => undefined,
        closeWindows: () => undefined,
        forgetStatus: () => undefined,
        remove: () => void (listed = false),
        dropFromEnabled: () => undefined,
        clearSession: cleaner.clear,
        goingAway,
        tellNotCleared: () => undefined,
        tellNotRemoved: () => undefined,
      },
      store.id,
    );
    await settled();
    ask.mockClear();
    wiped();
    await removing;
    await settled();
    expect([listed, fake.FakeWindow.all.length, ask.mock.calls]).toEqual([false, count, []]);
    // Added again later, the store is like any other.
    expect(openStoreWindow(store)).not.toBeNull();
    choose('Wyczyść sesję');
    await settled();
    wiped();
    await settled();
    expect(fake.FakeWindow.all).toHaveLength(count + 2);
  });

  /** The user picks "Wyczyść sesję" in the store's window and confirms; what the program then says. */
  async function cleared(clear: (id: string) => Promise<boolean>): Promise<unknown[]> {
    openStoreWindow(store);
    setStoreCleaner({ busy: () => false, clearing: () => false, clear });
    ask.mockClear();
    choose('Wyczyść sesję');
    await settled();
    return ask.mock.calls.slice(1).map((args) => (args.at(-1) as { message: string }).message);
  }

  it('from the menu ends with a new window at the start page and what it does not do on the server', async () => {
    const clear = vi.fn(async (id: string) => (await closeStoreWindows(id), true));
    const said = await cleared(clear);
    expect(clear.mock.calls).toEqual([[store.id]]);
    expect(fake.FakeWindow.getAllWindows().filter((w) => w.webContents.session === fake.sessionOf(`persist:store-${store.id}`))).toEqual([newest()]);
    expect(newest().loaded).toEqual([homeUrl]);
    expect(said).toEqual([
      'Wyczyszczono logowanie w programie. Na serwerze hurtowni sesja może trwać, dopóki nie wygaśnie. Żeby zakończyć ją od razu, użyj „Wyloguj” na stronie hurtowni.',
    ]);
    expect(ask.mock.calls.at(-1)![0]).toBe(newest());
  });

  it('from the menu says when it did not end, and opens nothing', async () => {
    const said = await cleared(async (id) => (await closeStoreWindows(id), false));
    expect(newest().destroyed).toBe(true);
    expect(said).toEqual(['Nie udało się wyczyścić wszystkiego. Program dokończy to przy następnym uruchomieniu.']);
  });

  describe('that was neither done nor written down', () => {
    const LOST =
      'Nie udało się wyczyścić logowania ani zapisać, że trzeba to dokończyć. Po zamknięciu programu logowanie może zostać na dysku. Sprawdź, czy na dysku jest wolne miejsce, i spróbuj jeszcze raz.';
    const last = (): { message: string; buttons: string[] } => ask.mock.calls.at(-1)!.at(-1) as never;

    it('promises nothing after a restart and offers another try, as long as the user wants one', async () => {
      let tries = 0;
      const clear = vi.fn(async () => (tries += 1) === 3);
      setStoreCleaner({ busy: () => tries < 3, clearing: () => false, clear, unsaved: () => (tries < 3 ? [store.id] : []) });
      ask.mockResolvedValue({ response: 0 });
      await tellNotCleared();
      expect(clear.mock.calls).toEqual(Array(3).fill([store.id]));
      expect(ask.mock.calls.map((args) => (args.at(-1) as { message: string }).message)).toEqual([LOST, LOST, LOST, 'Wyczyszczono.']);
      expect((ask.mock.calls[0]!.at(-1) as { buttons: string[] }).buttons).toEqual(['Spróbuj jeszcze raz', 'Zamknij']);
    });

    it('ends when the user closes the message, or once the next start knows', async () => {
      const clear = vi.fn(async () => false);
      let lost = [store.id];
      setStoreCleaner({ busy: () => true, clearing: () => false, clear, unsaved: () => lost });
      ask.mockResolvedValueOnce({ response: 1 });
      await tellNotCleared();
      expect(clear).not.toHaveBeenCalled();
      ask.mockResolvedValue({ response: 0 });
      clear.mockImplementation(async () => ((lost = []), false));
      await tellNotCleared();
      expect(clear).toHaveBeenCalledOnce();
      expect(last().message).toBe('Nie udało się wyczyścić wszystkiego. Program dokończy to przy następnym uruchomieniu.');
    });

    it('is offered again by whatever wants to open the store', async () => {
      const clear = vi.fn(async () => false);
      setStoreCleaner({ busy: () => true, clearing: () => false, clear, unsaved: () => [store.id] });
      ask.mockResolvedValue({ response: 1 });
      expect(openStoreWindow(store)).toBeNull();
      openLoginPage(store);
      await settled();
      expect(ask).toHaveBeenCalledOnce();
      expect(last().message).toBe(LOST);
      expect(() => createSearchDriver(store)).toThrow('sesji nie udało się wyczyścić — kliknij „otwórz”, żeby spróbować jeszcze raz');
    });
  });

  it('is not started for a window that went while the question was open', async () => {
    ask.mockImplementationOnce(async () => (newest().close(), { response: 0 }));
    const clear = vi.fn(async () => true);
    expect(await cleared(clear)).toEqual([]);
    expect(clear).not.toHaveBeenCalled();
  });
});
