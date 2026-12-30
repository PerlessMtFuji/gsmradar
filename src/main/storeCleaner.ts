// Clears the sessions of stores so that it always comes to an end: a store is written down before anything is touched and
// crossed off once its session is clean, and what did not end is finished at the next start. A second list holds the
// sessions the wizard uses for stores not saved yet, so that none is left behind by a program that ended halfway. What
// clearing means (closing pages, wiping a session) comes from programCleaner.ts.

export interface StoreCleaner {
  /** Its session is being cleared, or waits for a restart to be: nothing may be opened in it. */
  busy(storeId: string): boolean;
  /** Its session is being cleared right now, so it is only a moment. */
  clearing(storeId: string): boolean;
  /** Never throws; false: what is left is cleared at the next start, unless the store is among `unsaved`. */
  clear(storeId: string): Promise<boolean>;
  /**
   * Stores neither cleared nor written down, so the next start will know nothing of them. For these `clear` tries again, or
   * at least writes the store down.
   */
  unsaved(): string[];
  /**
   * Call before any session exists; returns the stores still not clean. `listed` says whether a store is on the user's
   * list: its session is never taken for one a wizard left behind. Without it those of the wizard are left alone.
   */
  finishPending(listed?: (storeId: string) => boolean): string[];
  /** Removes sessions not used yet in this run, by ids that pass `isStoreId`; false: as for `clear`. Never throws. */
  removeUnused(storeIds: string[]): boolean;
  /** Writes down that the wizard is about to use the session of a store not saved yet; false: it could not be written, so do not. */
  reserve(storeId: string): boolean;
  /** The store has been saved: its session stays. A cleared one is released by itself. */
  release(storeId: string): void;
}

export interface StoreCleanerDeps {
  readPending(): string[];
  savePending(ids: string[]): void;
  /** The wizard's list. */
  readReserved(): string[];
  saveReserved(ids: string[]): void;
  /** Closes every page of the store; resolves once they are gone. */
  closeStore(id: string): Promise<void>;
  wipe(id: string): Promise<void>;
  /** Removes the folder of a session not used yet. */
  removeFolder(id: string): void;
}

export const MSG_SESSION_BUSY = 'sesja czeka na wyczyszczenie — uruchom program ponownie';
export const MSG_SESSION_UNSAVED = 'sesji nie udało się wyczyścić — kliknij „otwórz”, żeby spróbować jeszcze raz';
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
  /** Those of them that are not on the list either, and what may be done about each without a restart. */
  const unsaved = new Map<string, () => Promise<boolean>>();

  /** The disk may refuse a list; that must stop neither the clearing nor the program. False when it did. */
  const tryTo = (change: () => void): boolean => {
    try {
      change();
      return true;
    } catch (e) {
      console.error('nie zapisano listy sesji do wyczyszczenia', e);
      return false;
    }
  };
  const writeDown = (id: string): boolean =>
    tryTo(() => {
      const listed = deps.readPending();
      if (!listed.includes(id)) deps.savePending([...listed, id]);
    });
  const crossOff = (id: string): void => void tryTo(() => deps.savePending(deps.readPending().filter((other) => other !== id)));
  const release = (id: string): void =>
    void tryTo(() => {
      const reserved = deps.readReserved();
      if (reserved.includes(id)) deps.saveReserved(reserved.filter((other) => other !== id));
    });

  /** The session is still not clean; with `again` it may be cleared in this run, if the list did not take it. */
  const leave = (id: string, again: () => Promise<boolean>): false => {
    unfinished.add(id);
    if (writeDown(id)) unsaved.delete(id);
    else unsaved.set(id, again);
    return false;
  };
  const cleared = (id: string): true => {
    unfinished.delete(id);
    unsaved.delete(id);
    crossOff(id);
    release(id);
    return true;
  };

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
  /** Removes a session not used in this run. */
  const removeNow = async (id: string): Promise<boolean> => (removeFolder(id) ? cleared(id) : leave(id, () => removeNow(id)));

  const clearNow = async (id: string): Promise<boolean> => {
    let timer: NodeJS.Timeout | undefined;
    /** Its pages are gone and nothing is being wiped any more. */
    let settled = false;
    writeDown(id);
    try {
      const work = async (): Promise<void> => {
        await deps.closeStore(id);
        await deps.wipe(id).catch((e: unknown) => {
          settled = true;
          throw e;
        });
      };
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('przekroczono czas')), LIMIT_MS);
      });
      await Promise.race([work(), late]);
    } catch (e) {
      console.error('nie wyczyszczono sesji hurtowni', e);
      // With a page that may still be there, a clearing that seems to work proves nothing: only the list can help.
      const onlyWrite = async (): Promise<boolean> => leave(id, onlyWrite);
      return leave(id, settled ? () => clearNow(id) : onlyWrite);
    } finally {
      clearTimeout(timer);
    }
    return cleared(id);
  };

  return {
    busy: (id) => running.has(id) || unfinished.has(id),
    clearing: (id) => running.has(id),
    clear(id) {
      const already = running.get(id);
      if (already) return already;
      const again = unsaved.get(id);
      if (unfinished.has(id) && !again) return Promise.resolve(false);
      let done = (_clean: boolean): void => undefined;
      const clearing = new Promise<boolean>((resolve) => (done = resolve));
      // Busy before the first page is closed: a page may ask for the same clearing as it goes.
      running.set(id, clearing);
      void (again ?? (() => clearNow(id)))().then((clean) => {
        running.delete(id);
        done(clean);
      });
      return clearing;
    },
    unsaved: () => [...unsaved.keys()],
    finishPending(listed) {
      const removed = new Set<string>();
      tryTo(() => {
        const listed = deps.readPending();
        if (listed.length === 0) return;
        for (const id of new Set(listed)) {
          if (isStoreId(id) && removeFolder(id)) removed.add(id);
        }
        deps.savePending([...unfinished]);
      });
      if (listed) {
        tryTo(() => {
          const reserved = new Set(deps.readReserved());
          if (reserved.size === 0) return;
          const left: string[] = [];
          for (const id of reserved) {
            if (listed(id) || removed.has(id) || !isStoreId(id)) continue;
            if (unfinished.has(id) || !removeFolder(id)) left.push(id);
          }
          deps.saveReserved(left);
        });
      }
      return [...unfinished];
    },
    removeUnused(ids) {
      // All of them before the first goes: the user has decided about all.
      ids.forEach(writeDown);
      let all = true;
      for (const id of ids) {
        if (removeFolder(id)) cleared(id);
        else all = leave(id, () => removeNow(id));
      }
      return all;
    },
    reserve: (id) =>
      tryTo(() => {
        const reserved = deps.readReserved();
        if (!reserved.includes(id)) deps.saveReserved([...reserved, id]);
      }),
    release,
  };
}
