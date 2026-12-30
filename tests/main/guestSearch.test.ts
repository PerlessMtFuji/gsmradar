// The guest search of the wizard on a page made up here: what it does when that page does not answer.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { PageDriver } from '../../src/core/runner';

const ses = { clearStorageData: vi.fn(async (): Promise<void> => undefined), clearCache: vi.fn(async (): Promise<void> => undefined) };
/** The sessions of the guest pages, in order. */
const partitions: string[] = [];
vi.mock('electron', () => ({
  BaseWindow: class {},
  BrowserWindow: class {},
  WebContentsView: class {},
  ipcMain: {},
  Menu: {},
  dialog: {},
  shell: {},
  app: {},
  session: { fromPartition: () => ses },
}));
let page: PageDriver;
vi.mock('../../src/main/electronDriver', async (original) => ({ ...(await original<object>()), createElectronDriver: (_store: unknown, o: { partition: string }) => (partitions.push(o.partition), page) }));

const { guestSearch } = await import('../../src/main/teachWindow');

const never = () => new Promise<never>(() => undefined);
const HOME = 'https://sklep.pl/';
const search = () => guestSearch({ id: 'sklep', name: 'Sklep', homeUrl: HOME }, { kind: 'url', url: `${HOME}s?q=lcd` }, '.card');

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  partitions.length = 0;
  page = {
    start: async () => undefined,
    probe: async () => '.card',
    loaded: async () => true,
    snapshot: async () => ({ html: '<html></html>', url: HOME }),
    dispose: vi.fn(),
  };
});
afterEach(() => void vi.useRealTimers());

it.each(['start', 'probe', 'snapshot'] as const)('ends as not checked, and leaves nothing behind, when %s never answers', async (step) => {
  page[step] = never;
  const done = vi.fn();
  void search().then(done);
  await vi.advanceTimersByTimeAsync(25_000);
  expect(done.mock.calls).toEqual([[null]]);
  expect(page.dispose).toHaveBeenCalledTimes(1);
  expect([ses.clearStorageData.mock.calls.length, ses.clearCache.mock.calls.length]).toEqual([1, 1]);
});

it('still reads a page whose cards never came: that tells whether a login is needed', async () => {
  page.probe = async () => null;
  const searching = search();
  await vi.advanceTimersByTimeAsync(16_000);
  expect(await searching).toEqual({ html: '<html></html>', url: HOME });
});

it('uses a session again only once it has been wiped', async () => {
  const check = async (): Promise<unknown> => {
    const done = vi.fn();
    void search().then(done);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(done).toHaveBeenCalledTimes(1);
    return done.mock.calls[0]![0];
  };
  const seen = { html: '<html></html>', url: HOME };
  expect([await check(), await check()]).toEqual([seen, seen]);
  // Never ends, or fails: the answer comes all the same, and the next guest starts clean.
  ses.clearStorageData.mockImplementationOnce(never);
  expect(await check()).toEqual(seen);
  ses.clearCache.mockRejectedValueOnce(new Error('zajęte'));
  expect(await check()).toEqual(seen);
  await check();
  const [a, b, c, d, e] = partitions;
  expect([a === b, b === c, new Set([c, d, e]).size]).toEqual([true, true, 3]);
  expect(partitions.filter((p) => p.startsWith('persist:'))).toEqual([]);
});

it('does not share a session with a check that is still under way', async () => {
  void search();
  void search();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(new Set(partitions).size).toBe(2);
});
