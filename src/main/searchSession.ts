import type { StoreAdapter } from '../core/adapter';
import { type PageDriver, type RunOptions, runStoreSearch } from '../core/runner';
import type { Settings, StoreUpdate } from '../shared/types';

export interface SearchSessionDeps {
  /** Read at the start of every search, so stores added or removed in between are taken into account. */
  getAdapters: () => StoreAdapter[];
  makeDriver: (storeId: string) => PageDriver;
  parse: RunOptions['parse'];
  getSettings: () => Settings;
  emit: (u: StoreUpdate) => void;
}

export interface SearchSession {
  search(query: string): number;
  /** Stops the store's part of the running search (a removed store); nothing more is emitted for it. */
  cancel(storeId: string): void;
}

/**
 * Runs searches across all stores in parallel. Starting a new search cancels the
 * one in flight, and nothing from a cancelled search is emitted afterwards.
 */
export function createSearchSession(deps: SearchSessionDeps): SearchSession {
  let lastId = 0;
  /** The running search's stores, each with its own stop switch. */
  let current = new Map<string, AbortController>();
  let currentQuery: string | undefined;
  let running = 0;

  return {
    cancel(storeId) {
      current.get(storeId)?.abort();
    },
    search(query) {
      // Enter held down or an impatient second click must not send the shops the same request again.
      if (query === currentQuery && running > 0) return lastId;
      currentQuery = query;
      running = 0;
      for (const controller of current.values()) controller.abort();
      const mine = (current = new Map());
      const searchId = ++lastId;
      const settings = deps.getSettings();

      for (const adapter of deps.getAdapters()) {
        const storeId = adapter.id;
        if (settings.disabledStores.includes(storeId)) {
          deps.emit({ searchId, storeId, status: { kind: 'disabled' }, products: [] });
          continue;
        }
        deps.emit({ searchId, storeId, status: { kind: 'searching' }, products: [] });

        let driver: PageDriver;
        try {
          driver = deps.makeDriver(storeId);
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          deps.emit({ searchId, storeId, status: { kind: 'error', message }, products: [] });
          continue;
        }
        running += 1;
        const controller = new AbortController();
        mine.set(storeId, controller);
        void runStoreSearch(adapter, query, driver, {
          timeoutMs: settings.timeoutMs,
          signal: controller.signal,
          parse: deps.parse,
        }).then((outcome) => {
          // A newer search has taken over; its own count started from zero.
          if (current !== mine) return;
          running -= 1;
          if (outcome && !controller.signal.aborted) deps.emit({ searchId, storeId, ...outcome });
        });
      }
      return searchId;
    },
  };
}
