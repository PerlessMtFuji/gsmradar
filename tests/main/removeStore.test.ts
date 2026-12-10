import { describe, expect, it, vi } from 'vitest';
import type { StoreSource } from '../../src/core/recipeStore';
import { removeStore, type RemoveStoreDeps } from '../../src/main/removeStore';

function setup(over: Partial<RemoveStoreDeps> = {}) {
  const calls: string[] = [];
  const own = new Map([
    ['u-nowa-pl', 'Nowa'],
    ['u-wspierana-pl', 'Wspierana'],
    ['u-czysta-pl', 'Czysta'],
    ['gsmok', 'GSMOK'],
  ]);
  const sources = new Map<string, StoreSource>([
    ['u-nowa-pl', 'user'],
    ['u-wspierana-pl', 'user-over-supported'],
    ['u-czysta-pl', 'supported'],
    ['gsmok', 'built-in'],
  ]);
  const deps: RemoveStoreDeps = {
    nameOf: (id) => own.get(id),
    source: (id) => sources.get(id),
    confirm: vi.fn(async (question: string) => {
      calls.push(`confirm ${question}`);
      return true;
    }),
    cancelSearch: (id) => void calls.push(`cancel ${id}`),
    closeWindows: async (id) => {
      await Promise.resolve();
      calls.push(`close ${id}`);
    },
    forgetStatus: (id) => void calls.push(`forget ${id}`),
    remove: (id) => {
      own.delete(id);
      calls.push(`remove ${id}`);
    },
    dropFromDisabled: (id) => void calls.push(`drop ${id}`),
    clearSession: async (id) => void calls.push(`clear ${id}`),
    ...over,
  };
  return { deps, calls };
}

describe('removeStore', () => {
  it('asks, then stops everything of the store before removing it and clearing its session', async () => {
    const { deps, calls } = setup();
    await removeStore(deps, 'u-nowa-pl');
    expect(calls).toEqual([
      'confirm Usunąć hurtownię Nowa? Zostaniesz z niej wylogowany w programie.',
      'cancel u-nowa-pl',
      'close u-nowa-pl',
      'forget u-nowa-pl',
      'remove u-nowa-pl',
      'drop u-nowa-pl',
      'clear u-nowa-pl',
    ]);
  });

  it('restores the supported version without clearing the login or touching the disabled list', async () => {
    const { deps, calls } = setup();
    await removeStore(deps, 'u-wspierana-pl');
    expect(calls).toEqual([
      'confirm Przywrócić wersję wspieraną?',
      'cancel u-wspierana-pl',
      'close u-wspierana-pl',
      'forget u-wspierana-pl',
      'remove u-wspierana-pl',
    ]);
  });

  it('does nothing for a purely supported or built-in store, without asking', async () => {
    const { deps, calls } = setup();
    for (const id of ['u-czysta-pl', 'gsmok']) await removeStore(deps, id);
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('does nothing when the user cancels', async () => {
    const { deps, calls } = setup({ confirm: async () => false });
    await removeStore(deps, 'u-nowa-pl');
    expect(calls).toEqual([]);
  });

  it('ignores built-in or unknown stores and anything that is not an id, without asking', async () => {
    const { deps, calls } = setup();
    for (const id of ['gsmok', 'zzz', 42, undefined, null]) await removeStore(deps, id);
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('does nothing more when the store went away while the question was open', async () => {
    const { deps, calls } = setup();
    deps.confirm = async () => {
      deps.nameOf = () => undefined;
      return true;
    };
    await removeStore(deps, 'u-nowa-pl');
    expect(calls).toEqual([]);
  });

  it('still forgets the store in the disabled list when clearing its session fails', async () => {
    const { deps, calls } = setup({ clearSession: async () => Promise.reject(new Error('busy')) });
    await expect(removeStore(deps, 'u-nowa-pl')).rejects.toThrow('busy');
    expect(calls).toContain('drop u-nowa-pl');
  });
});
