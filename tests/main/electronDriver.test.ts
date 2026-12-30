import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NavGuard } from '../../src/main/navGuard';

vi.mock('electron', () => ({}));

const { createPageDriver, parseHtml, watchRequest } = await import('../../src/main/electronDriver');
const { RefusedError } = await import('../../src/main/navGuard');

const url = 'https://sklep.pl/s?q=lcd';
const driver = (o: { load?: () => Promise<void>; refused?: string; found?: string | null }) => {
  const wc = { once: vi.fn(), isDestroyed: () => false, loadURL: vi.fn(async () => undefined), executeJavaScript: vi.fn(async () => o.found ?? null) };
  const guard: NavGuard = { load: vi.fn(o.load ?? (async () => undefined)), refusedHost: () => o.refused ?? null };
  return { wc, guard, d: createPageDriver(wc as unknown as Electron.WebContents, () => undefined, guard) };
};

it('reads a page with a broken style without writing its address anywhere', () => {
  const said = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
  try {
    expect(parseHtml('<style>@import "http://"; a {</style><p>x</p>', url).querySelector('p')?.textContent).toBe('x');
    expect(said.flatMap((s) => s.mock.calls)).toEqual([]);
  } finally {
    vi.restoreAllMocks();
  }
});

describe('a guarded page driver', () => {
  it('loads through the guard only', async () => {
    const { d, guard, wc } = driver({});
    await d.start({ kind: 'url', url });
    expect(guard.load).toHaveBeenCalledExactlyOnceWith(url);
    expect(wc.loadURL).not.toHaveBeenCalled();
  });

  it('says where the store has moved, and words other failures as before', async () => {
    const refused = driver({ load: () => Promise.reject(new RefusedError('sklep.com.pl')) });
    await expect(refused.d.start({ kind: 'url', url })).rejects.toThrow('hurtownia przeniosła się na inny adres: sklep.com.pl');
    const offline = driver({ load: () => Promise.reject(Object.assign(new Error('x'), { code: 'ERR_NAME_NOT_RESOLVED' })) });
    await expect(offline.d.start({ kind: 'url', url })).rejects.toThrow('brak połączenia z internetem');
  });

  it('does not wait for the search box of a page that wants to go elsewhere', async () => {
    const { d } = driver({ refused: 'sklep.com.pl' });
    await expect(d.start({ kind: 'form', url, inputSelector: '#q', query: 'lcd' })).rejects.toThrow('sklep.com.pl');
    expect(d.refusedHost?.()).toBe('sklep.com.pl');
  });
});

describe('a page that is slow to answer', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** Electron holds a script back until the main frame has loaded; one given to the frame itself runs at once. */
  function slowPage(o: { loading?: boolean; waiting?: boolean; answers?: boolean } = {}) {
    const state = { loading: o.loading ?? false, waiting: o.waiting ?? false, destroyed: false };
    const direct = vi.fn(async (code: string): Promise<unknown> => (code.includes('outerHTML') ? '<html></html>' : '.p'));
    const executeJavaScript = vi.fn(async () => {
      if (o.answers === false) return new Promise(() => undefined);
      while (state.loading) await new Promise((resolve) => setTimeout(resolve, 10));
      return '.p';
    });
    const wc = {
      isDestroyed: () => state.destroyed,
      isLoading: () => state.loading,
      isLoadingMainFrame: () => state.loading,
      isWaitingForResponse: () => state.waiting,
      getURL: () => url,
      executeJavaScript,
      mainFrame: { executeJavaScript: direct },
    };
    return { state, direct, executeJavaScript, d: createPageDriver(wc as unknown as Electron.WebContents, () => undefined) };
  }
  const answerOf = <T,>(asked: Promise<T>): (() => T | 'none') => {
    let got: T | 'none' = 'none';
    void asked.then((answer) => (got = answer));
    return () => got;
  };

  it('is waited for as long as it loads, asked only once', async () => {
    const { d, state, executeJavaScript } = slowPage({ loading: true });
    const got = answerOf(d.probe(['.p']));
    await vi.advanceTimersByTimeAsync(40_000);
    expect(got()).toBe('none');
    state.loading = false;
    await vi.advanceTimersByTimeAsync(20);
    expect(got()).toBe('.p');
    expect(executeJavaScript).toHaveBeenCalledTimes(1);
  });

  it('is given up when it has loaded, and does not count as loaded until it answers', async () => {
    const { d, executeJavaScript } = slowPage({ answers: false });
    const got = answerOf(d.probe(['.p']));
    await vi.advanceTimersByTimeAsync(2000);
    expect(got()).toBe('none');
    await vi.advanceTimersByTimeAsync(2000);
    expect([got(), await d.loaded()]).toEqual([null, false]);
    executeJavaScript.mockResolvedValue('.p');
    expect([await d.probe(['.p']), await d.loaded()]).toEqual(['.p', true]);
  });

  it('is let go once it is closed', async () => {
    const { d, state } = slowPage({ loading: true });
    const got = answerOf(d.probe(['.p']));
    state.destroyed = true;
    await vi.advanceTimersByTimeAsync(500);
    expect(got()).toBeNull();
  });

  it('is looked at and read while it still loads when asked to', async () => {
    const { d, executeJavaScript } = slowPage({ loading: true });
    expect(await d.probe(['.p'], true)).toBe('.p');
    expect(await d.snapshot(true)).toEqual({ html: '<html></html>', url });
    expect(executeJavaScript).not.toHaveBeenCalled();
  });

  it('is not taken for the page that is still on its way', async () => {
    const { d, direct } = slowPage({ loading: true, waiting: true });
    expect(await d.probe(['.p'], true)).toBeNull();
    expect(direct).not.toHaveBeenCalled();
  });

  it('goes only through the given way to run scripts', async () => {
    const execute = vi.fn(async () => '.p');
    const { direct } = slowPage();
    const wc = { isDestroyed: () => false, isWaitingForResponse: () => false, mainFrame: { executeJavaScript: direct } };
    const d = createPageDriver(wc as unknown as Electron.WebContents, () => undefined, undefined, execute);
    expect(await d.probe(['.p'], true)).toBe('.p');
    expect([execute.mock.calls.length, direct.mock.calls.length]).toEqual([1, 0]);
  });
});

describe('the request that brings the results', () => {
  type Details = { id: number; webContentsId?: number; statusCode?: number };
  function watched() {
    const listeners: Record<string, (d: Details, cb?: (r: object) => void) => void> = {};
    const filters: unknown[] = [];
    const on = (name: string) => (filter: unknown, listener: (d: Details) => void) => {
      filters.push(filter);
      listeners[name] = listener;
    };
    const webRequest = { onBeforeRequest: on('sent'), onCompleted: on('completed'), onErrorOccurred: on('failed') };
    const wc = { id: 7, session: { webRequest } } as unknown as Electron.WebContents;
    const state = watchRequest(wc, 'https://sklep.pl/api/szukaj*');
    const passed = vi.fn();
    return {
      state, filters, passed,
      sent: (id: number, webContentsId = 7) => listeners.sent?.({ id, webContentsId }, passed),
      completed: (id: number, statusCode = 200, webContentsId = 7) => listeners.completed?.({ id, webContentsId, statusCode }),
      failed: (id: number, webContentsId = 7) => listeners.failed?.({ id, webContentsId }),
    };
  }

  it('is followed from being sent to its answer, and never held back', () => {
    const w = watched();
    expect(w.state()).toBe('none');
    w.sent(1);
    expect(w.passed).toHaveBeenCalledExactlyOnceWith({});
    expect(w.state()).toBe('pending');
    w.completed(1);
    expect(w.state()).toBe('done');
    expect(w.filters).toEqual(Array(3).fill({ urls: ['https://sklep.pl/api/szukaj*'] }));
  });

  it('has failed when it was cut off or the shop answered with an error', () => {
    const cut = watched();
    cut.sent(1);
    cut.failed(1);
    expect(cut.state()).toBe('failed');
    const broken = watched();
    broken.sent(1);
    broken.completed(1, 503);
    expect(broken.state()).toBe('failed');
  });

  it('is the last one sent: what became of those before it no longer matters', () => {
    const w = watched();
    w.sent(1);
    w.sent(2);
    w.failed(1);
    expect(w.state()).toBe('pending');
    w.completed(2);
    expect(w.state()).toBe('done');
  });

  it('is only the one of this page, not of another window of the shop', () => {
    const w = watched();
    w.sent(1, 8);
    expect(w.passed).toHaveBeenCalledOnce();
    expect(w.state()).toBe('none');
  });
});
