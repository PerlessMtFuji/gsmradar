// Clears the sessions of stores so that it always comes to an end: a store is written down before anything is touched and
// crossed off once its session is clean, and what did not end is finished at the next start. What clearing means
// (closing pages, wiping a session) comes from programCleaner.ts.

export interface StoreCleaner {
  /** Its session is being cleared, or waits for a restart to be: nothing may be opened in it. */
  busy(storeId: string): boolean;
  /** Its session is being cleared right now, so it is only a moment. */
  clearing(storeId: string): boolean;
  /** Never throws; false: what is left is cleared at the next start. */
  clear(storeId: string): Promise<boolean>;
  /** Call before any session exists; returns the stores still not clean. */
  finishPending(): string[];
  /** Removes sessions not used yet in this run, by ids that pass `isStoreId`; false: what is left goes at the next start. Never throws. */
  removeUnused(storeIds: string[]): boolean;
}

export interface StoreCleanerDeps {
  readPending(): string[];
  savePending(ids: string[]): void;
  /** Closes every page of the store; resolves once they are gone. */
  closeStore(id: string): Promise<void>;
  wipe(id: string): Promise<void>;
  /** Removes the folder of a session not used yet. */
  removeFolder(id: string): void;
}

export const MSG_SESSION_BUSY = 'sesja czeka na wyczyszczenie — uruchom program ponownie';
export const MSG_CLEARING = 'trwa czyszczenie sesji — spróbuj za chwilę';
const LIMIT_MS = 15_000;
/**
 * Whether a session with this id may be removed by the name of its folder: the list, or the disk, may name anything. Lets
 * through what recipeIdForHost makes of a host, without the few characters ("`{}*) that such a folder name cannot have.
 * A letter or digit comes first: `store-~1` is the short name Windows gives to the folder of some other store.
 */
export const isStoreId = (id: string): boolean => /^[a-z0-9][a-z0-9_$&'()+,;=!~-]*$/.test(id);

export function createStoreCleaner(deps: StoreCleanerDeps): StoreCleaner {
  const running = new Map<string, Promise<boolean>>();
  /** Not clean until the program starts again. */
  const unfinished = new Set<string>();

  /** The disk may refuse the list; that must stop neither the clearing nor the program. */
  const tryTo = (change: () => void): void => {
    try {
      change();
    } catch (e) {
      console.error('nie zapisano listy sesji do wyczyszczenia', e);
    }
  };
  const writeDown = (id: string): void =>
    tryTo(() => {
      const listed = deps.readPending();
      if (!listed.includes(id)) deps.savePending([...listed, id]);
    });
  const crossOff = (id: string): void => tryTo(() => deps.savePending(deps.readPending().filter((other) => other !== id)));

  const removeFolder = (id: string): boolean => {
    try {
      deps.removeFolder(id);
      return true;
    } catch (e) {
      console.error('nie usunięto sesji hurtowni', e);
      unfinished.add(id);
      return false;
    }
  };

  const clearNow = async (id: string): Promise<boolean> => {
    let timer: NodeJS.Timeout | undefined;
    writeDown(id);
    try {
      const work = async (): Promise<void> => {
        await deps.closeStore(id);
        await deps.wipe(id);
      };
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('przekroczono czas')), LIMIT_MS);
      });
      await Promise.race([work(), late]);
    } catch (e) {
      console.error('nie wyczyszczono sesji hurtowni', e);
      unfinished.add(id);
      writeDown(id);
      return false;
    } finally {
      clearTimeout(timer);
    }
    crossOff(id);
    return true;
  };

  return {
    busy: (id) => running.has(id) || unfinished.has(id),
    clearing: (id) => running.has(id),
    clear(id) {
      if (unfinished.has(id)) return Promise.resolve(false);
      const already = running.get(id);
      if (already) return already;
      let done = (_clean: boolean): void => undefined;
      const clearing = new Promise<boolean>((resolve) => (done = resolve));
      // Busy before the first page is closed: a page may ask for the same clearing as it goes.
      running.set(id, clearing);
      void clearNow(id).then((clean) => {
        running.delete(id);
        done(clean);
      });
      return clearing;
    },
    finishPending() {
      tryTo(() => {
        const listed = deps.readPending();
        if (listed.length === 0) return;
        for (const id of new Set(listed)) {
          if (isStoreId(id)) removeFolder(id);
        }
        deps.savePending([...unfinished]);
      });
      return [...unfinished];
    },
    removeUnused(ids) {
      // All of them before the first goes: the user has decided about all.
      ids.forEach(writeDown);
      let all = true;
      for (const id of ids) {
        if (removeFolder(id)) crossOff(id);
        else all = false;
      }
      return all;
    },
  };
}
