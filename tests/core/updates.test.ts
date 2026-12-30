import { describe, expect, it, vi } from 'vitest';
import { createUpdates, FINISH_TIMEOUT_MS, releaseUrl, type Installed, type UpdateSource } from '../../src/core/updates';
import type { UpdateState } from '../../src/shared/api';

type Event = Parameters<Parameters<UpdateSource['on']>[0]>[0];

function setup() {
  let fire = (_e: Event): void => undefined;
  const source = {
    check: vi.fn(async (): Promise<void> => undefined),
    install: vi.fn(async (_restart: boolean): Promise<Installed> => 'started'),
    on: (cb: (e: Event) => void) => void (fire = cb),
  };
  const seen: UpdateState[] = [];
  const updates = createUpdates(source, (s) => seen.push(s));
  return { source, seen, updates, fire: (e: Event) => fire(e) };
}

describe('createUpdates', () => {
  it('answers the user who asked: checking, then the newest version', async () => {
    const { updates, seen, fire } = setup();
    await updates.check(true);
    fire({ type: 'none' });
    expect(seen).toEqual([{ kind: 'checking' }, { kind: 'current' }]);
    expect(updates.state()).toEqual({ kind: 'current' });
  });

  it('tells the user when checking failed', async () => {
    const { updates, seen, fire } = setup();
    await updates.check(true);
    fire({ type: 'error' });
    expect(seen).toEqual([{ kind: 'checking' }, { kind: 'failed' }]);
  });

  it('tells the user once when the check is rejected as well', async () => {
    const { updates, source, seen, fire } = setup();
    source.check.mockImplementationOnce(async () => {
      fire({ type: 'error' });
      throw new Error('offline');
    });
    await expect(updates.check(true)).resolves.toBeUndefined();
    expect(seen).toEqual([{ kind: 'checking' }, { kind: 'failed' }]);
    source.check.mockRejectedValueOnce(new Error('offline'));
    await updates.check(true);
    expect(seen.slice(2)).toEqual([{ kind: 'checking' }, { kind: 'failed' }]);
  });

  it.each(['none', 'error'] as const)('stays silent in the background on %s', async (type) => {
    const { updates, seen, fire } = setup();
    await updates.check(false);
    fire({ type });
    expect(seen).toEqual([]);
    expect(updates.state()).toEqual({ kind: 'idle' });
  });

  it('stays silent when a background check is rejected', async () => {
    const { updates, source, seen } = setup();
    source.check.mockRejectedValueOnce(new Error('offline'));
    await expect(updates.check(false)).resolves.toBeUndefined();
    expect(seen).toEqual([]);
  });

  it.each([true, false])('shows the download and the ready version (by the user: %s)', async (byUser) => {
    const { updates, seen, fire } = setup();
    await updates.check(byUser);
    fire({ type: 'available', version: '1.1.0' });
    fire({ type: 'downloaded', version: '1.1.0' });
    expect(seen.slice(-2)).toEqual([
      { kind: 'downloading', version: '1.1.0' },
      { kind: 'ready', version: '1.1.0' },
    ]);
  });

  it.each([
    [false, 'idle'],
    [true, 'failed'],
  ])('ends a broken download started by the user: %s as %s, and may check again', async (byUser, kind) => {
    const { updates, source, fire } = setup();
    await updates.check(byUser);
    fire({ type: 'available', version: '1.1.0' });
    fire({ type: 'error' });
    expect(updates.state()).toEqual({ kind });
    await updates.check(false);
    expect(source.check).toHaveBeenCalledTimes(2);
  });

  it('answers a click made while a background check runs, without checking twice', async () => {
    const { updates, source, seen, fire } = setup();
    await updates.check(false);
    await updates.check(true);
    expect(source.check).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([{ kind: 'checking' }]);
    fire({ type: 'none' });
    expect(updates.state()).toEqual({ kind: 'current' });
  });

  it('does not start another check while downloading', async () => {
    const { updates, source, fire } = setup();
    await updates.check(false);
    fire({ type: 'available', version: '1.1.0' });
    await updates.check(true);
    expect(source.check).toHaveBeenCalledTimes(1);
    expect(updates.state()).toEqual({ kind: 'downloading', version: '1.1.0' });
  });

  it('keeps a ready update whatever comes later', async () => {
    const { updates, source, seen, fire } = setup();
    await updates.check(false);
    fire({ type: 'available', version: '1.1.0' });
    fire({ type: 'downloaded', version: '1.1.0' });
    const shown = seen.length;
    await updates.check(true);
    fire({ type: 'error' });
    expect(source.check).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(shown);
    expect(updates.state()).toEqual({ kind: 'ready', version: '1.1.0' });
  });

  it('ends a download that turned out to be nothing new, asked for or not', async () => {
    const { updates, fire } = setup();
    await updates.check(false);
    fire({ type: 'available', version: '1.1.0' });
    fire({ type: 'none' });
    expect(updates.state()).toEqual({ kind: 'idle' });
  });

  it('ends a download it did not ask for itself', () => {
    const { updates, fire } = setup();
    fire({ type: 'available', version: '1.1.0' });
    fire({ type: 'error' });
    expect(updates.state()).toEqual({ kind: 'idle' });
  });
});

describe('a newer version the program may not install', () => {
  /** The program knows of 1.1.0, but has no key to check it with. */
  async function offered() {
    const all = setup();
    await all.updates.check(false);
    all.fire({ type: 'available', version: '1.1.0' });
    all.fire({ type: 'unverified', version: '1.1.0' });
    expect(all.updates.state()).toEqual({ kind: 'available', version: '1.1.0' });
    all.seen.length = 0;
    all.source.check.mockClear();
    return all;
  }

  it.each([true, false])('ends the check, with or without a download (by the user: %s)', async (byUser) => {
    const { updates, source, seen, fire } = setup();
    await updates.check(byUser);
    fire({ type: 'unverified', version: '1.1.0' });
    expect(seen.at(-1)).toEqual({ kind: 'available', version: '1.1.0' });
    await updates.check(false);
    expect(source.check).toHaveBeenCalledTimes(2);
  });

  it.each([
    [false, 'none'],
    [false, 'error'],
    [true, 'none'],
    [true, 'error'],
  ] as const)('stays through a later check (by the user: %s) that ends in %s', async (byUser, type) => {
    const { updates, source, seen, fire } = await offered();
    await updates.check(byUser);
    fire({ type });
    expect(source.check).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);
    expect(updates.state()).toEqual({ kind: 'available', version: '1.1.0' });
  });

  it('stays when a later check is rejected', async () => {
    const { updates, source, seen } = await offered();
    source.check.mockRejectedValueOnce(new Error('offline'));
    await updates.check(true);
    expect(seen).toEqual([]);
  });

  it('stays when the user asks while a background check runs', async () => {
    const { updates, source, seen, fire } = await offered();
    await updates.check(false);
    await updates.check(true);
    fire({ type: 'none' });
    expect(source.check).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);
  });

  it.each(['unverified', 'error', 'none'] as const)('shows no download when the same version is found again, ending in %s', async (type) => {
    const { updates, seen, fire } = await offered();
    await updates.check(false);
    fire({ type: 'available', version: '1.1.0' });
    fire(type === 'unverified' ? { type, version: '1.1.0' } : { type });
    expect(seen).toEqual([]);
    expect(updates.state()).toEqual({ kind: 'available', version: '1.1.0' });
  });

  it('becomes ready when the same version passes the next time', async () => {
    const { updates, seen, fire } = await offered();
    await updates.check(false);
    fire({ type: 'available', version: '1.1.0' });
    fire({ type: 'downloaded', version: '1.1.0' });
    expect(seen).toEqual([{ kind: 'ready', version: '1.1.0' }]);
  });

  it.each(['error', 'none'] as const)('shows the download of one newer still and offers that one after %s', async (type) => {
    const { updates, seen, fire } = await offered();
    await updates.check(true);
    fire({ type: 'available', version: '1.2.0' });
    fire({ type });
    expect(seen).toEqual([
      { kind: 'downloading', version: '1.2.0' },
      { kind: 'available', version: '1.2.0' },
    ]);
    await updates.check(false);
    expect(updates.state()).toEqual({ kind: 'available', version: '1.2.0' });
  });
});

describe('a version whose signature is wrong', () => {
  async function rejected() {
    const all = setup();
    await all.updates.check(false);
    all.fire({ type: 'available', version: '1.1.0' });
    all.fire({ type: 'rejected', version: '1.1.0' });
    return all;
  }

  it('warns, installs nothing and leads to no download', async () => {
    const { updates, source } = await rejected();
    expect(updates.state()).toEqual({ kind: 'rejected', version: '1.1.0' });
    expect(releaseUrl(updates.state())).toBeNull();
    await updates.restart();
    await updates.finish();
    expect(source.install).not.toHaveBeenCalled();
  });

  it.each(['none', 'error'] as const)('keeps the warning through a later check that ends in %s', async (type) => {
    const { updates, fire } = await rejected();
    await updates.check(true);
    fire({ type });
    expect(updates.state()).toEqual({ kind: 'rejected', version: '1.1.0' });
  });

  it('keeps it when a newer version does not download: that one was not checked either', async () => {
    const { updates, fire } = await rejected();
    await updates.check(true);
    fire({ type: 'available', version: '1.2.0' });
    expect(updates.state()).toEqual({ kind: 'downloading', version: '1.2.0' });
    fire({ type: 'error' });
    expect(updates.state()).toEqual({ kind: 'rejected', version: '1.1.0' });
  });

  it('gives way to a version that passes', async () => {
    const { updates, fire } = await rejected();
    await updates.check(false);
    fire({ type: 'available', version: '1.1.1' });
    fire({ type: 'downloaded', version: '1.1.1' });
    expect(updates.state()).toEqual({ kind: 'ready', version: '1.1.1' });
  });

  it('is said of a file changed after the download too', async () => {
    const { updates, source, fire } = setup();
    fire({ type: 'downloaded', version: '1.1.0' });
    source.install.mockResolvedValueOnce('rejected');
    await updates.restart();
    expect(updates.state()).toEqual({ kind: 'rejected', version: '1.1.0' });
  });
});

describe('installing', () => {
  function ready() {
    const all = setup();
    all.fire({ type: 'downloaded', version: '1.1.0' });
    return all;
  }

  it('installs only a ready update, on a click or when the program closes', async () => {
    const { updates, source, fire } = setup();
    const nothing = async (): Promise<void> => {
      await updates.restart();
      await updates.finish();
      expect(source.install).not.toHaveBeenCalled();
    };
    await nothing();
    await updates.check(true);
    await nothing();
    fire({ type: 'available', version: '1.1.0' });
    await nothing();
    fire({ type: 'unverified', version: '1.1.0' });
    await nothing();
  });

  it('starts the program again after a click, not after closing it', async () => {
    const clicked = ready();
    await clicked.updates.restart();
    expect(clicked.source.install.mock.calls).toEqual([[true]]);
    const closed = ready();
    await closed.updates.finish();
    expect(closed.source.install.mock.calls).toEqual([[false]]);
  });

  it('starts one installer on a double click and on closing right after it, whatever is reported meanwhile', async () => {
    const { updates, source, fire } = ready();
    let started = (_how: Installed): void => undefined;
    source.install.mockImplementationOnce(() => new Promise((done) => (started = done)));
    void updates.restart();
    void updates.restart();
    fire({ type: 'error' });
    void updates.restart();
    let closed = false;
    const finishing = updates.finish().then(() => (closed = true));
    await new Promise((done) => setTimeout(done, 5));
    // The program must not quit before the installer has started.
    expect(closed).toBe(false);
    started('started');
    await finishing;
    await updates.restart();
    await updates.finish();
    expect(source.install.mock.calls).toEqual([[true]]);
  });

  it.each<[string, () => Promise<Installed>]>([
    ['does not start', async () => 'failed'],
    ['breaks', async () => Promise.reject(new Error('plik'))],
  ])('offers the release page when installing %s, and may check again', async (_name, install) => {
    const { updates, source, seen } = ready();
    source.install.mockImplementationOnce(install);
    await updates.restart();
    expect(seen.at(-1)).toEqual({ kind: 'available', version: '1.1.0' });
    await updates.restart();
    expect(source.install).toHaveBeenCalledTimes(1);
    await updates.check(false);
    expect(source.check).toHaveBeenCalledTimes(1);
  });

  it('can install a version that passes after one was refused', async () => {
    const { updates, source, fire } = ready();
    source.install.mockResolvedValueOnce('rejected');
    await updates.restart();
    fire({ type: 'downloaded', version: '1.1.0' });
    await updates.restart();
    expect(source.install).toHaveBeenCalledTimes(2);
  });

  it('lets the program close when installing breaks or hangs', async () => {
    const broken = ready();
    broken.source.install.mockRejectedValueOnce(new Error('plik'));
    await expect(broken.updates.finish()).resolves.toBeUndefined();

    vi.useFakeTimers();
    try {
      const hung = ready();
      hung.source.install.mockImplementationOnce(() => new Promise(() => undefined));
      let closed = false;
      void hung.updates.finish().then(() => (closed = true));
      await vi.advanceTimersByTimeAsync(FINISH_TIMEOUT_MS - 1);
      expect(closed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('releaseUrl', () => {
  it('leads to the release page of the version found', () => {
    expect(releaseUrl({ kind: 'available', version: '1.2.3' })).toBe('https://github.com/PerlessMtFuji/gsmradar/releases/tag/v1.2.3');
  });

  it.each(['1.2', '1.2.3-beta', 'v1.2.3', '1.2.3/../../x', '1.2.3?a=1', '1.2.3\n', ''])('opens nothing for %j', (version) => {
    expect(releaseUrl({ kind: 'available', version })).toBeNull();
  });

  it.each<UpdateState>([
    { kind: 'idle' },
    { kind: 'checking' },
    { kind: 'current' },
    { kind: 'failed' },
    { kind: 'downloading', version: '1.2.3' },
    { kind: 'ready', version: '1.2.3' },
    { kind: 'rejected', version: '1.2.3' },
  ])('opens nothing while $kind', (state) => {
    expect(releaseUrl(state)).toBeNull();
  });
});
