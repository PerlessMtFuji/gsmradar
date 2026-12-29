import type { StoreAdapter } from '../core/adapter';
import { type PageDriver, type RunOptions, runStoreSearch } from '../core/runner';
import { selectedStores } from '../shared/settings';
import type { Settings, StoreUpdate } from '../shared/types';

export interface SearchSessionDeps {
  /** Read at the start of every search, so stores added or removed in between are taken into account. */
  getAdapters: () => StoreAdapter[];
  makeDriver: (storeId: string) => PageDriver;
  parse: RunOptions['parse'];
  getSettings: () => Settings;
  emit: (u: StoreUpdate) => void;
  /** How many stores may work at once; the rest wait as "queued". Default 6. */
  maxParallel?: number;
  /** Told why a store's search ran out of time. */
  onTimeout?: RunOptions['onTimeout'];
}

export interface SearchSession {
  search(query: string): number;
  /**
   * Stops the store's part of the running search (a removed store); nothing more is emitted for it, except `reason` when
   * given and the store had not finished: it stays on the list and must not seem to be searching.
   */
  cancel(storeId: string, reason?: string): void;
  /**
   * The next search is a real one even when it repeats the running one: the user was in a store's own window
   * and may have logged in there. One search uses this up.
   */
  forgetRepeat(): void;
}

const DEFAULT_MAX_PARALLEL = 6;

/**
 * Runs searches across the stores the user selected, at most `maxParallel` at a time (the rest wait in list order).
 * Starting a new search cancels the one in flight and clears its queue, and nothing from a
 * cancelled search is emitted afterwards.
 */
export function createSearchSession(deps: SearchSessionDeps): SearchSession {
  const maxParallel = Math.max(1, deps.maxParallel ?? DEFAULT_MAX_PARALLEL);
  let lastId = 0;
  /** The running search's stores that are working, each with its own stop switch. */
  let current = new Map<string, AbortController>();
  /** The running search's stores still waiting for a free slot. */
  let waiting: StoreAdapter[] = [];
  /** The phrase whose repeat is not searched again while stores are working; undefined: the next search is a real one. */
  let currentQuery: string | undefined;
  /** The stores the running search was started for and how it words the query; a change makes the same phrase a new search. */
  let currentStores = '';
  /** Stores of the current search that are working or waiting. */
  let pending = 0;
  /**
   * An update the window could not take must not stop the queue: a slot or a pending count lost to a throw
   * would leave waiting stores "w kolejce" and make a repeat of the phrase a no-op for the rest of the search.
   */
  const emit = (u: StoreUpdate): boolean => {
    try {
      deps.emit(u);
      return true;
    } catch {
      return false;
    }
  };

  const forgetRepeat = (): void => {
    currentQuery = undefined;
  };

  return {
    forgetRepeat,
    cancel(storeId, reason) {
      // Selected again, the store has to be searched again, also while the others are still working.
      forgetRepeat();
      const working = current.get(storeId);
      working?.abort();
      const at = waiting.findIndex((a) => a.id === storeId);
      if (at >= 0) {
        // A store that never started frees no slot, but it no longer counts as pending.
        waiting.splice(at, 1);
        pending -= 1;
      }
      if (reason !== undefined && (working || at >= 0)) {
        emit({ searchId: lastId, storeId, status: { kind: 'error', message: reason }, products: [] });
      }
    },
    search(query) {
      // Enter held down or an impatient second click must not send the shops the same request again.
      const settings = deps.getSettings();
      const selected = selectedStores(deps.getAdapters(), settings);
      const storesKey = JSON.stringify([settings.useSynonyms, ...selected.map((a) => a.id)]);
      if (query === currentQuery && storesKey === currentStores && pending > 0) return lastId;
      currentQuery = query;
      currentStores = storesKey;
      pending = 0;
      for (const controller of current.values()) controller.abort();
      const mine = (current = new Map());
      const queue: StoreAdapter[] = (waiting = []);
      const searchId = ++lastId;
      let active = 0;

      const isCurrent = () => current === mine;

      /** Gives every free slot to the next waiting store; a stale search starts nothing. */
      const pump = (): void => {
        while (isCurrent() && active < maxParallel && queue.length > 0) {
          const adapter = queue.shift();
          if (!adapter) break;
          const storeId = adapter.id;
          if (!emit({ searchId, storeId, status: { kind: 'searching' }, products: [] })) {
            pending -= 1;
            continue;
          }
          let driver: PageDriver;
          try {
            driver = deps.makeDriver(storeId);
          } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            pending -= 1;
            emit({ searchId, storeId, status: { kind: 'error', message }, products: [] });
            continue;
          }
          active += 1;
          const controller = new AbortController();
          mine.set(storeId, controller);
          let released = false;
          const release = (): void => {
            if (released) return;
            released = true;
            mine.delete(storeId);
            // A newer search has taken over; its own counts started from zero.
            if (!isCurrent()) return;
            active -= 1;
            pending -= 1;
            pump();
          };
          void runStoreSearch(adapter, query, driver, {
            timeoutMs: settings.timeoutMs,
            signal: controller.signal,
            parse: deps.parse,
            translate: settings.useSynonyms,
            ...(deps.onTimeout ? { onTimeout: deps.onTimeout } : {}),
          }).then(
            (outcome) => {
              if (isCurrent() && outcome && !controller.signal.aborted) emit({ searchId, storeId, ...outcome });
              release();
            },
            (e: unknown) => {
              if (isCurrent() && !controller.signal.aborted) {
                const message = e instanceof Error ? e.message : String(e);
                emit({ searchId, storeId, status: { kind: 'error', message }, products: [] });
              }
              release();
            },
          );
        }
      };

      // Only the stores the user selected are searched; the others get no page and no update.
      for (const adapter of selected) {
        const storeId = adapter.id;
        queue.push(adapter);
        pending += 1;
        if (queue.length > maxParallel) emit({ searchId, storeId, status: { kind: 'queued' }, products: [] });
      }
      pump();
      return searchId;
    },
  };
}
