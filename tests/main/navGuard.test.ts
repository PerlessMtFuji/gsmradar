import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  class Emitter {
    private listeners = new Map<string, ((...args: unknown[]) => void)[]>();
    on(event: string, cb: (...args: unknown[]) => void): void {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), cb]);
    }
    once(event: string, cb: (...args: unknown[]) => void): void {
      const once = (...args: unknown[]): void => {
        this.off(event, once);
        cb(...args);
      };
      this.on(event, once);
    }
    off(event: string, cb: (...args: unknown[]) => void): void {
      this.listeners.set(event, (this.listeners.get(event) ?? []).filter((l) => l !== cb));
    }
    emit(event: string, ...args: unknown[]): void {
      for (const cb of this.listeners.get(event) ?? []) cb(...args);
    }
  }
  return {
    Emitter,
    /** What the user answers: the button's number; tests that hold the question open replace it. */
    dialog: { showMessageBox: vi.fn(async (..._args: unknown[]) => ({ response: 0 })) },
    shell: { openExternal: vi.fn(async () => undefined) },
  };
});

vi.mock('electron', () => ({ dialog: fake.dialog, shell: fake.shell }));

const { approvedOrigins, guardNavigation, guardStorePage, guardStoreWindow, showAddress } = await import('../../src/main/navGuard');

const failed = (code: string): Error => Object.assign(new Error(code), { code });
const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A page whose loads end only when the test says so. */
class FakeWc extends fake.Emitter {
  loads: { url: string; done: () => void; fail: (e: Error) => void }[] = [];
  url = '';
  written: string[] = [];
  openHandler: (d: { url: string }) => { action: string } = () => ({ action: 'allow' });
  setWindowOpenHandler(handler: (d: { url: string }) => { action: string }): void {
    this.openHandler = handler;
  }
  loadURL(url: string): Promise<void> {
    return new Promise((done, fail) => this.loads.push({ url, done, fail }));
  }
  getURL = (): string => this.url;
  destroyed = false;
  isDestroyed = (): boolean => this.destroyed;
  mainFrame = {
    executeJavaScript: async (code: string): Promise<void> => void this.written.push(code),
  };
  get urls(): string[] {
    return this.loads.map((l) => l.url);
  }
  /** Emits a navigation the page wants; true when it was let through. */
  wants(event: 'will-navigate' | 'will-redirect', url: string, isMainFrame = true): boolean {
    let stopped = false;
    this.emit(event, { url, isMainFrame, preventDefault: () => (stopped = true) });
    return !stopped;
  }
  acts(type: string, modifiers: string[] = []): void {
    this.emit('input-event', {}, { type, modifiers });
  }
  arrive(url: string): void {
    this.url = url;
    this.emit('did-navigate', {}, url);
  }
}

class FakeWindow extends fake.Emitter {
  webContents = new FakeWc();
  visible = true;
  titles: string[] = [];
  setTitle(title: string): void {
    this.titles.push(title);
  }
  isVisible = (): boolean => this.visible;
  isDestroyed = (): boolean => false;
}

const homeUrl = 'https://sklep.pl/';
const foreign = 'https://accounts.example/x';
const guarded = (approved: ReadonlySet<string> = new Set()) => {
  const wc = new FakeWc();
  const onForeign = vi.fn<(url: string) => void>();
  return { wc, onForeign, guard: guardNavigation(wc as unknown as Electron.WebContents, { homeUrl, approved, onForeign }) };
};

beforeEach(() => {
  fake.dialog.showMessageBox.mockReset().mockResolvedValue({ response: 0 });
  fake.shell.openExternal.mockClear();
});

describe('guardNavigation', () => {
  it.each(['will-navigate', 'will-redirect'] as const)('stops %s to another site and reports it', (event) => {
    const { wc, onForeign, guard } = guarded();
    expect(wc.wants(event, foreign)).toBe(false);
    expect(onForeign).toHaveBeenCalledExactlyOnceWith(foreign);
    expect(guard.refusedHost()).toBe('accounts.example');
    expect(wc.urls).toEqual([]);
  });

  it.each(['will-navigate', 'will-redirect'] as const)('lets %s through to the store, to an approved address and in frames', (event) => {
    const { wc, onForeign, guard } = guarded(new Set(['https://accounts.example']));
    expect(wc.wants(event, 'https://b2b.sklep.pl/x')).toBe(true);
    expect(wc.wants(event, foreign)).toBe(true);
    expect(wc.wants(event, 'https://captcha.example/', false)).toBe(true);
    expect(onForeign).not.toHaveBeenCalled();
    expect(guard.refusedHost()).toBeNull();
  });

  it('stops a blocked address without asking', () => {
    const { wc, onForeign, guard } = guarded();
    expect(wc.wants('will-navigate', 'http://accounts.example/')).toBe(false);
    expect(guard.refusedHost()).toBe('accounts.example');
    expect(wc.wants('will-navigate', 'file:///C:/x')).toBe(false);
    expect(onForeign).not.toHaveBeenCalled();
  });

  it('forgets a refusal once the page has moved on', () => {
    const { wc, guard } = guarded();
    wc.wants('will-navigate', foreign);
    wc.arrive('https://sklep.pl/x');
    expect(guard.refusedHost()).toBeNull();
  });

  it('opens the store over https instead of http, once per address until a page arrives', async () => {
    const { wc, guard } = guarded();
    expect(wc.wants('will-navigate', 'http://sklep.pl/x')).toBe(false);
    await tick();
    expect(wc.urls).toEqual(['https://sklep.pl/x']);
    // The store sends the https address back to http.
    expect(wc.wants('will-redirect', 'http://sklep.pl/x')).toBe(false);
    await tick();
    expect(wc.urls).toEqual(['https://sklep.pl/x']);
    expect(guard.refusedHost()).toBe('sklep.pl');
    wc.arrive('https://sklep.pl/y');
    expect(wc.wants('will-navigate', 'http://sklep.pl/x')).toBe(false);
    await tick();
    expect(wc.urls).toEqual(['https://sklep.pl/x', 'https://sklep.pl/x']);
  });

  it('gives up on a page that keeps sending itself back to http after it has loaded', async () => {
    const { wc, guard } = guarded();
    for (let i = 0; i < 20; i += 1) {
      wc.wants('will-navigate', 'http://sklep.pl/');
      await tick();
      if (guard.refusedHost() !== null) break;
      wc.arrive('https://sklep.pl/');
    }
    expect(guard.refusedHost()).toBe('sklep.pl');
    expect(wc.loads.length).toBeLessThanOrEqual(10);
  });

  it('gives up on a loop whose address changes every time, whether or not its pages arrive', async () => {
    for (const arrives of [false, true]) {
      const { wc, guard } = guarded();
      let i = 0;
      for (; i < 50 && guard.refusedHost() === null; i += 1) {
        wc.wants(arrives ? 'will-navigate' : 'will-redirect', `http://s${i}.sklep.pl/?n=${i}`);
        await tick();
        if (arrives && guard.refusedHost() === null) wc.arrive(`https://s${i}.sklep.pl/?n=${i}`);
      }
      expect(guard.refusedHost()).toBe(`s${i - 1}.sklep.pl`);
      expect(wc.loads.length).toBeLessThanOrEqual(arrives ? 10 : 5);
    }
  });

  it('keeps opening http links a user clicks, however many', async () => {
    const { wc, guard } = guarded();
    for (let i = 0; i < 40; i += 1) {
      wc.acts('mouseDown');
      wc.wants('will-navigate', `http://sklep.pl/${i % 2}`);
      await tick();
      wc.arrive(`https://sklep.pl/${i % 2}`);
    }
    expect(wc.loads).toHaveLength(40);
    expect(guard.refusedHost()).toBeNull();
  });

  it('never opens a new window; an allowed target opens in the same one', async () => {
    const { wc, onForeign, guard } = guarded();
    expect(wc.openHandler({ url: 'https://sklep.pl/pdf' })).toEqual({ action: 'deny' });
    expect(wc.openHandler({ url: 'http://sklep.pl/doc' })).toEqual({ action: 'deny' });
    expect(wc.openHandler({ url: foreign })).toEqual({ action: 'deny' });
    expect(wc.openHandler({ url: 'about:blank' })).toEqual({ action: 'deny' });
    await tick();
    expect(wc.urls).toEqual(['https://sklep.pl/pdf', 'https://sklep.pl/doc']);
    expect(onForeign).toHaveBeenCalledExactlyOnceWith(foreign);
    // The page itself has not gone anywhere: a refused advert is no reason to give up on it.
    expect(guard.refusedHost()).toBeNull();
  });
});

describe('NavGuard.load', () => {
  it('ends with the page', async () => {
    const { wc, guard } = guarded();
    const loading = guard.load('https://sklep.pl/x');
    wc.loads[0]!.done();
    await expect(loading).resolves.toBeUndefined();
    expect(wc.urls).toEqual(['https://sklep.pl/x']);
  });

  it('never even starts loading another site', async () => {
    const { wc, onForeign, guard } = guarded();
    await expect(guard.load(foreign)).rejects.toThrow('hurtownia przeniosła się na inny adres: accounts.example');
    expect(onForeign).toHaveBeenCalledExactlyOnceWith(foreign);
    await expect(guard.load('http://accounts.example/')).rejects.toThrow('hurtownia przeniosła się na inny adres: accounts.example');
    await expect(guard.load('file:///C:/x')).rejects.toThrow('nie udało się otworzyć strony');
    expect(wc.urls).toEqual([]);
  });

  it('loads an http address of the store over https', async () => {
    const { wc, guard } = guarded();
    void guard.load('http://sklep.pl/x').catch(() => undefined);
    expect(wc.urls).toEqual(['https://sklep.pl/x']);
  });

  it('names the host a redirect wanted to go to', async () => {
    const { wc, guard } = guarded();
    const loading = guard.load(homeUrl);
    wc.wants('will-redirect', 'https://sklep.com.pl/');
    wc.loads[0]!.fail(failed('ERR_FAILED'));
    await expect(loading).rejects.toThrow('hurtownia przeniosła się na inny adres: sklep.com.pl');
  });

  it('waits for the https page when the store redirects to http', async () => {
    const { wc, guard } = guarded();
    const ended = vi.fn();
    const loading = guard.load(homeUrl).then(ended);
    wc.wants('will-redirect', 'http://sklep.pl/start');
    wc.loads[0]!.fail(failed('ERR_FAILED'));
    await tick();
    await tick();
    expect(wc.urls).toEqual([homeUrl, 'https://sklep.pl/start']);
    expect(ended).not.toHaveBeenCalled();
    wc.emit('dom-ready');
    await loading;
    expect(ended).toHaveBeenCalledOnce();
  });

  it('gives the reason when the https page sends back to http again, or does not open', async () => {
    const { wc, guard } = guarded();
    const looping = guard.load(homeUrl);
    wc.wants('will-redirect', 'http://sklep.pl/');
    wc.loads[0]!.fail(failed('ERR_FAILED'));
    await tick();
    wc.wants('will-redirect', 'http://sklep.pl/');
    wc.loads[1]!.fail(failed('ERR_FAILED'));
    await expect(looping).rejects.toThrow('hurtownia przeniosła się na inny adres: sklep.pl');
    expect(wc.loads).toHaveLength(2);

    const refused = guard.load(homeUrl);
    wc.wants('will-redirect', 'http://sklep.pl/');
    wc.loads[2]!.fail(failed('ERR_FAILED'));
    await tick();
    wc.loads[3]!.fail(failed('ERR_CONNECTION_REFUSED'));
    await expect(refused).rejects.toMatchObject({ code: 'ERR_CONNECTION_REFUSED' });
  });

  it('passes on a failure that is no refusal, also after an earlier refusal', async () => {
    const { wc, guard } = guarded();
    wc.wants('will-navigate', foreign);
    const loading = guard.load(homeUrl);
    wc.loads[0]!.fail(failed('ERR_NAME_NOT_RESOLVED'));
    await expect(loading).rejects.toMatchObject({ code: 'ERR_NAME_NOT_RESOLVED' });
  });
});

describe('approvedOrigins', () => {
  it('keeps one set per store', () => {
    approvedOrigins('a').add('https://accounts.example');
    expect(approvedOrigins('a').has('https://accounts.example')).toBe(true);
    expect(approvedOrigins('b').size).toBe(0);
  });
});

describe('showAddress', () => {
  const titled = (url: string) => {
    const win = new FakeWindow();
    win.webContents.url = url;
    showAddress(win as unknown as Electron.BaseWindow, win.webContents as unknown as Electron.WebContents, 'Sklep');
    return win;
  };

  it('shows the host of the page and the name of the store, from the start and after every move', () => {
    const win = titled('https://sklep.pl/challenge');
    win.webContents.arrive('https://xn--skep-11a.pl:8443/a?b=1');
    expect(win.titles).toEqual(['sklep.pl — Sklep', 'xn--skep-11a.pl:8443 — Sklep']);
  });

  it('shows only the name when the page has no host or did not open', () => {
    const win = titled('');
    win.webContents.arrive('https://sklep.pl/');
    win.webContents.arrive('about:blank');
    win.webContents.arrive('https://sklep.pl/');
    win.webContents.emit('did-fail-load', {}, -3, '', 'https://sklep.pl/x', true);
    win.webContents.emit('did-fail-load', {}, -105, '', 'https://sklep.pl/x', false);
    expect(win.titles).toEqual(['Sklep', 'sklep.pl — Sklep', 'Sklep', 'sklep.pl — Sklep']);
    win.webContents.emit('did-fail-load', {}, -105, '', 'https://sklep.pl/x', true);
    expect(win.titles.at(-1)).toBe('Sklep');
  });

  it('does not let the page change the title', () => {
    const preventDefault = vi.fn();
    titled('https://sklep.pl/').emit('page-title-updated', { preventDefault }, 'Bank');
    expect(preventDefault).toHaveBeenCalledOnce();
  });
});

describe('guardStoreWindow', () => {
  let count = 0;
  const opened = () => {
    const win = new FakeWindow();
    const store = { id: `s${++count}`, name: 'Sklep', homeUrl };
    return { win, wc: win.webContents, store, guard: guardStoreWindow(win as unknown as Electron.BrowserWindow, store) };
  };

  it('asks in the words of the program, with "Anuluj" as the default and the Esc answer', async () => {
    const { win, wc, store } = opened();
    wc.wants('will-navigate', 'https://sklep.pl.evil.example/login');
    expect(fake.dialog.showMessageBox).toHaveBeenCalledExactlyOnceWith(win, {
      type: 'question',
      buttons: ['Anuluj', 'Otwórz w mojej przeglądarce', 'Zezwól w tym oknie'],
      defaultId: 0,
      cancelId: 0,
      message: 'Strona hurtowni Sklep chce przejść do sklep.pl.evil.example. Wpisuj tam hasło tylko wtedy, gdy znasz ten adres.',
    });
    await tick();
    expect(wc.urls).toEqual([]);
    expect(approvedOrigins(store.id).size).toBe(0);
    expect(fake.shell.openExternal).not.toHaveBeenCalled();
  });

  it('opens the address in the user\'s browser when asked to', async () => {
    fake.dialog.showMessageBox.mockResolvedValue({ response: 1 });
    const { wc, store } = opened();
    wc.wants('will-navigate', foreign);
    await tick();
    expect(fake.shell.openExternal).toHaveBeenCalledExactlyOnceWith(foreign);
    expect(wc.urls).toEqual([]);
    expect(approvedOrigins(store.id).size).toBe(0);
  });

  it.each([
    ['https://accounts.example/login?client_id=a&state=TEST&code=TEST&sid=TEST#id_token=TEST', 'https://accounts.example/login?client_id=a'],
    ['https://accounts.example/login;jsessionid=TEST?a=1', 'https://accounts.example/'],
  ])('hands the browser no session data of %s', async (url, clean) => {
    fake.dialog.showMessageBox.mockResolvedValue({ response: 1 });
    const { wc } = opened();
    wc.wants('will-navigate', url);
    await tick();
    expect(fake.shell.openExternal).toHaveBeenCalledExactlyOnceWith(clean);
  });

  it('approves exactly that origin and goes there when allowed', async () => {
    fake.dialog.showMessageBox.mockResolvedValue({ response: 2 });
    const { wc, store } = opened();
    wc.wants('will-navigate', foreign);
    await tick();
    expect([...approvedOrigins(store.id)]).toEqual(['https://accounts.example']);
    expect(wc.urls).toEqual([foreign]);
  });

  it('asks one question at a time, and again once it is answered and the user acts', async () => {
    let answer = (_: { response: number }): void => undefined;
    fake.dialog.showMessageBox.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const { wc } = opened();
    wc.wants('will-navigate', foreign);
    expect(wc.wants('will-navigate', 'https://inny.example/')).toBe(false);
    expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(1);
    answer({ response: 0 });
    await tick();
    wc.acts('rawKeyDown');
    wc.wants('will-navigate', 'https://inny.example/');
    expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(2);
  });

  it('does not follow new windows while hidden: they would take the results away', async () => {
    const { win, wc } = opened();
    win.visible = false;
    expect(wc.openHandler({ url: 'https://sklep.pl/promocja' })).toEqual({ action: 'deny' });
    expect(wc.openHandler({ url: 'http://sklep.pl/promocja' })).toEqual({ action: 'deny' });
    await tick();
    expect(wc.urls).toEqual([]);
    win.visible = true;
    expect(wc.openHandler({ url: 'https://sklep.pl/promocja' })).toEqual({ action: 'deny' });
    await tick();
    expect(wc.urls).toEqual(['https://sklep.pl/promocja']);
  });

  it.each([0, 1])('after answer %i asks nothing more, about any site, until the user acts on the page', async (response) => {
    fake.dialog.showMessageBox.mockResolvedValue({ response });
    const { wc, guard } = opened();
    wc.wants('will-navigate', foreign);
    await tick();
    for (let i = 0; i < 10; i += 1) {
      expect(wc.wants('will-navigate', `https://${i}.evil.example/`)).toBe(false);
      expect(guard.refusedHost()).toBe(`${i}.evil.example`);
      wc.openHandler({ url: `https://${i}.evil.example/` });
      await tick();
    }
    // Neither the pointer passing over the page nor the key that answered the question is an act.
    wc.acts('mouseMove');
    wc.acts('keyUp');
    wc.acts('rawKeyDown', ['isautorepeat']);
    wc.wants('will-navigate', foreign);
    expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(1);

    wc.acts('mouseDown');
    wc.wants('will-navigate', foreign);
    expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(2);
    await tick();
    wc.wants('will-navigate', foreign);
    expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(2);
  });

  it('counts only what the user does after the answer', async () => {
    let answer = (_: { response: number }): void => undefined;
    fake.dialog.showMessageBox.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const { wc } = opened();
    wc.acts('mouseDown');
    wc.wants('will-navigate', foreign);
    wc.acts('mouseDown'); // the second half of a double click
    answer({ response: 0 });
    await tick();
    wc.wants('will-navigate', foreign);
    expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(1);
  });

  it('asks again when the program opens a page, and about the next site after a consent', async () => {
    const { wc, guard } = opened();
    wc.wants('will-navigate', foreign);
    await tick();
    fake.dialog.showMessageBox.mockResolvedValue({ response: 2 });
    void guard.open(homeUrl);
    wc.wants('will-redirect', foreign);
    expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(2);
    await tick();
    wc.wants('will-redirect', 'https://idp.example/');
    expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(3);
  });

  it('writes the reason once a page that wanted to go elsewhere by itself has stopped', () => {
    const { wc } = opened();
    wc.arrive('https://sklep.pl/');
    wc.emit('did-stop-loading');
    expect(wc.written).toEqual([]);
    wc.wants('will-navigate', 'http://sklep.com.pl/');
    wc.emit('did-stop-loading');
    expect(wc.written.join()).toContain('hurtownia przeniosła się na inny adres: sklep.com.pl');
  });

  it('never asks in a hidden window, and asks once the window is shown', () => {
    const { win, wc, guard } = opened();
    win.visible = false;
    expect(wc.wants('will-navigate', foreign)).toBe(false);
    expect(guard.refusedHost()).toBe('accounts.example');
    expect(fake.dialog.showMessageBox).not.toHaveBeenCalled();
    win.visible = true;
    wc.wants('will-navigate', foreign);
    expect(fake.dialog.showMessageBox).toHaveBeenCalledOnce();
  });

  it('writes the reason in the window when a page the program opens is refused or does not open', async () => {
    const { wc, guard } = opened();
    const refused = guard.open(homeUrl);
    wc.wants('will-redirect', 'http://sklep.com.pl/');
    wc.loads[0]!.fail(failed('ERR_FAILED'));
    expect(await refused).toBe(false);
    expect(wc.written.join()).toContain('hurtownia przeniosła się na inny adres: sklep.com.pl');

    const offline = guard.open(homeUrl);
    wc.loads[1]!.fail(failed('ERR_NAME_NOT_RESOLVED'));
    expect(await offline).toBe(false);
    expect(wc.written.at(-1)).toContain('brak połączenia z internetem');
  });

  it('writes nothing when another page took over', async () => {
    const { wc, guard } = opened();
    const loading = guard.open(homeUrl);
    wc.loads[0]!.fail(failed('ERR_ABORTED'));
    expect(await loading).toBe(true);
    expect(wc.written).toEqual([]);
  });
});

describe('guardStorePage', () => {
  let count = 0;
  const opened = (o: Parameters<typeof guardStorePage>[3] = {}) => {
    const win = new FakeWindow();
    const wc = win.webContents;
    const store = { id: `p${++count}`, name: 'Sklep', homeUrl };
    const guard = guardStorePage(win as unknown as Electron.BaseWindow, wc as unknown as Electron.WebContents, store, o);
    return { win, wc, store, guard };
  };

  it('neither asks nor writes while quiet, but still stops the page and names the host', async () => {
    let quiet = true;
    const { wc, guard } = opened({ quiet: () => quiet });
    const loading = guard.show(homeUrl);
    expect(wc.wants('will-redirect', foreign)).toBe(false);
    wc.loads[0]!.fail(failed('ERR_FAILED'));
    await expect(loading).rejects.toThrow('accounts.example');
    wc.emit('did-stop-loading');
    wc.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', homeUrl, true);
    expect(guard.refusedHost()).toBe('accounts.example');
    expect(fake.dialog.showMessageBox).not.toHaveBeenCalled();
    expect(wc.written).toEqual([]);
    quiet = false;
    wc.wants('will-navigate', foreign);
    expect(fake.dialog.showMessageBox).toHaveBeenCalledOnce();
  });

  it('show gives the reason in the page and to the caller, and lets the next question come', async () => {
    const { wc, guard } = opened();
    wc.wants('will-navigate', foreign);
    await tick();
    const loading = guard.show(homeUrl);
    wc.wants('will-redirect', foreign);
    expect(fake.dialog.showMessageBox).toHaveBeenCalledTimes(2);
    wc.loads[0]!.fail(failed('ERR_FAILED'));
    await expect(loading).rejects.toThrow('accounts.example');
    expect(wc.written.join()).toContain('hurtownia przeniosła się na inny adres: accounts.example');
  });

  it('writes nothing in a page the program must not touch', () => {
    const { wc } = opened({ mayWrite: () => false });
    wc.wants('will-navigate', foreign);
    wc.emit('did-stop-loading');
    expect(wc.written).toEqual([]);
  });

  it('forgets the question when its page is gone, though the window stays', async () => {
    let answer = (_: { response: number }): void => undefined;
    fake.dialog.showMessageBox.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const { wc, store } = opened();
    wc.wants('will-navigate', foreign);
    wc.destroyed = true;
    answer({ response: 2 });
    await tick();
    expect(approvedOrigins(store.id).size).toBe(0);
    expect(wc.urls).toEqual([]);
  });
});
