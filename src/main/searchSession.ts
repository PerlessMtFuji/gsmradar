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

/**
 * Runs searches across all stores in parallel. Starting a new search cancels the
 * one in flight, and nothing from a cancelled search is emitted afterwards.
 */
export function createSearchSession(deps: SearchSessionDeps): { search(query: string): number } {
  let lastId = 0;
  let current: AbortController | undefined;
  let currentQuery: string | undefined;
  let running = 0;

  return {
    search(query) {
      // Enter held down or an impatient second click must not send the shops the same request again.
      if (query === currentQuery && running > 0) return lastId;
      currentQuery = query;
      running = 0;
      current?.abort();
      const controller = (current = new AbortController());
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
        void runStoreSearch(adapter, query, driver, {
          timeoutMs: settings.timeoutMs,
          signal: controller.signal,
          parse: deps.parse,
        }).then((outcome) => {
          if (controller.signal.aborted) return;
          running -= 1;
          if (outcome) deps.emit({ searchId, storeId, ...outcome });
        });
      }
      return searchId;
    },
  };
}
