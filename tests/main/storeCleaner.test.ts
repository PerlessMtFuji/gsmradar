import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adapters } from '../../src/adapters';
import { recipeIdForHost } from '../../src/core/recipeStore';
import { normalizeAddress } from '../../src/core/teachFlow';
import { supportedRaw } from '../../src/stores/supported';
import { createStoreCleaner, isStoreId, type StoreCleanerDeps } from '../../src/main/storeCleaner';

/** The cleaner on made-up pages and sessions; `file` is what pending-clears.json holds, `calls` what was done. */
function setup(over: Partial<StoreCleanerDeps> = {}, file: string[] = []) {
  const calls: string[] = [];
  const disk = { file };
  const deps: StoreCleanerDeps = {
    readPending: () => disk.file,
    savePending: (ids) => {
      disk.file = ids;
      calls.push(`save ${ids.join(',')}`);
    },
    closeStore: async (id) => void calls.push(`close ${id}`),
    wipe: async (id) => void calls.push(`wipe ${id}`),
    removeFolder: (id) => void calls.push(`folder ${id}`),
    ...over,
  };
  return { cleaner: createStoreCleaner(deps), calls, disk };
}
const never = (): Promise<void> => new Promise(() => undefined);

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('clear', () => {
  it('writes the store down first, then closes its pages, wipes the session and crosses the store off', async () => {
    const { cleaner, calls, disk } = setup({}, ['inna']);
    const clearing = cleaner.clear('a');
    // Before anything is waited for: the program may end at any moment from here on.
    expect(calls).toEqual(['save inna,a', 'close a']);
    expect([cleaner.busy('a'), cleaner.clearing('a')]).toEqual([true, true]);
    expect(cleaner.busy('b')).toBe(false);
    expect(await clearing).toBe(true);
    expect(calls).toEqual(['save inna,a', 'close a', 'wipe a', 'save inna']);
    expect(disk.file).toEqual(['inna']);
    expect(cleaner.busy('a')).toBe(false);
  });

  it('wipes nothing while a page is still open', async () => {
    let closed = (): void => undefined;
    const { cleaner, calls } = setup({ closeStore: () => new Promise((resolve) => (closed = resolve)) });
    const clearing = cleaner.clear('a');
    await new Promise((resolve) => setImmediate(resolve));
    expect(calls).toEqual(['save a']);
    closed();
    expect(await clearing).toBe(true);
  });

  it.each(['closeStore', 'wipe'] as const)('leaves a store whose %s failed on the list, and busy until the restart', async (step) => {
    const { cleaner, calls, disk } = setup({ [step]: async () => Promise.reject(new Error('zajęte')) });
    expect(await cleaner.clear('a')).toBe(false);
    expect(disk.file).toEqual(['a']);
    expect([cleaner.busy('a'), cleaner.clearing('a')]).toEqual([true, false]);
    // Another try in this run would open what could not be closed: it waits for the next start.
    const done = calls.length;
    expect(await cleaner.clear('a')).toBe(false);
    expect(calls).toHaveLength(done);
    expect(await cleaner.clear('b')).toBe(false);
    expect(disk.file).toEqual(['a', 'b']);
  });

  it.each(['closeStore', 'wipe'] as const)('gives up on a %s that does not answer for 15 s', async (step) => {
    vi.useFakeTimers();
    const { cleaner, disk } = setup({ [step]: never });
    const ended = vi.fn();
    void cleaner.clear('a').then(ended);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(ended).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ended).toHaveBeenCalledWith(false);
    expect(disk.file).toEqual(['a']);
    expect(cleaner.busy('a')).toBe(true);
  });

  it('is one clearing however many ask for it, also from a page it is closing', async () => {
    let again: Promise<boolean> | undefined;
    const { cleaner, calls } = setup({
      closeStore: async (id) => {
        calls.push(`close ${id}`);
        again ??= cleaner.clear(id);
      },
    });
    const both = await Promise.all([cleaner.clear('a'), cleaner.clear('a'), cleaner.clear('b')]);
    expect([...both, await again]).toEqual([true, true, true, true]);
    expect(calls.filter((c) => c.startsWith('wipe'))).toEqual(['wipe a', 'wipe b']);
    expect(await cleaner.clear('a')).toBe(true);
    expect(calls.filter((c) => c === 'wipe a')).toHaveLength(2);
  });

  it('clears also when the list cannot be written, and tries to write it again when that fails', async () => {
    let refusals = 1;
    const disk: string[][] = [];
    const savePending = (ids: string[]): void => {
      if (refusals-- > 0) throw new Error('dysk pełny');
      disk.push(ids);
    };
    expect(await setup({ savePending }).cleaner.clear('a')).toBe(true);
    refusals = 1;
    disk.length = 0;
    expect(await setup({ savePending, wipe: () => Promise.reject(new Error('zajęte')) }).cleaner.clear('a')).toBe(false);
    expect(disk).toEqual([['a']]);
  });
});

describe('finishPending', () => {
  it('removes the folders of the stores on the list and nothing else', () => {
    const { cleaner, calls, disk } = setup({}, ['a', 'u-sklep-pl', 'a']);
    expect(cleaner.finishPending()).toEqual([]);
    expect(calls).toEqual(['folder a', 'folder u-sklep-pl', 'save ']);
    expect(disk.file).toEqual([]);
    expect(cleaner.busy('a')).toBe(false);
  });

  it('leaves out what is no id of a store', () => {
    const { cleaner, calls } = setup({}, ['', '..', '../..', 'a/../../b', 'a\\b', 'C:', 'A', 'a\n', '~1', '~2', '-~1', 'ok']);
    expect(cleaner.finishPending()).toEqual([]);
    expect(calls).toEqual(['folder ok', 'save ']);
  });

  it('knows the id of every store the wizard can add', () => {
    const ids = ['sklep_gsm.example.pl', 'www.B2B-Sklep.pl', 'skłep.pl', '1.sklep.pl:8443', "a+b~c$d&e'f(g)h,i;j=k!l.sklep.pl"].map((typed) => {
      const address = normalizeAddress(typed);
      return 'url' in address ? recipeIdForHost(address.url) : '';
    });
    expect(ids[0]).toBe('u-sklep_gsm-example-pl');
    const { cleaner, calls } = setup({}, ids);
    cleaner.finishPending();
    expect(calls).toEqual([...ids.map((id) => `folder ${id}`), 'save ']);
  });

  it('knows the ids of all stores that come with the program', () => {
    const ids = [...adapters, ...(supportedRaw as { id: string }[])].map((store) => store.id);
    expect(ids.length).toBeGreaterThan(20);
    expect(ids.filter((id) => !isStoreId(id))).toEqual([]);
  });

  it('keeps a store whose folder did not go, busy for this whole run', async () => {
    const removeFolder = (id: string): void => {
      if (id === 'a') throw new Error('EBUSY');
    };
    const { cleaner, disk } = setup({ removeFolder }, ['a', 'b']);
    expect(cleaner.finishPending()).toEqual(['a']);
    expect(disk.file).toEqual(['a']);
    expect([cleaner.busy('a'), cleaner.busy('b')]).toEqual([true, false]);
    expect(await cleaner.clear('a')).toBe(false);
  });

  it('writes nothing when there is nothing to finish, and never stops the program', () => {
    const { cleaner, calls } = setup();
    expect(cleaner.finishPending()).toEqual([]);
    expect(calls).toEqual([]);
    const fail = (): never => {
      throw new Error('dysk');
    };
    expect(setup({ readPending: fail }).cleaner.finishPending()).toEqual([]);
    expect(setup({ savePending: fail }, ['a']).cleaner.finishPending()).toEqual([]);
  });
});

describe('removeUnused', () => {
  it('writes the stores down before it removes any session, and crosses off what went', () => {
    const { cleaner, calls, disk } = setup({}, ['inna']);
    expect(cleaner.removeUnused(['a', 'b'])).toBe(true);
    expect(calls).toEqual(['save inna,a', 'save inna,a,b', 'folder a', 'save inna,b', 'folder b', 'save inna']);
    expect([disk.file, cleaner.busy('a')]).toEqual([['inna'], false]);
  });

  it('leaves what did not go for the next start, and busy until then', () => {
    const removeFolder = (id: string): void => {
      if (id === 'a') throw new Error('EBUSY');
    };
    const { cleaner, disk } = setup({ removeFolder });
    expect(cleaner.removeUnused(['a', 'b'])).toBe(false);
    expect([disk.file, cleaner.busy('a'), cleaner.busy('b')]).toEqual([['a'], true, false]);
  });

  it('removes also when the list cannot be written', () => {
    const { cleaner, calls } = setup({
      savePending: () => {
        throw new Error('dysk pełny');
      },
    });
    expect(cleaner.removeUnused(['a'])).toBe(true);
    expect(calls).toEqual(['folder a']);
  });
});
