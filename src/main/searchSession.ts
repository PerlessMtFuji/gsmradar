import type { StoreAdapter } from '../core/adapter';
import { type PageDriver, type RunOptions, runStoreSearch } from '../core/runner';
import type { Settings, StoreUpdate } from '../shared/types';

export interface SearchSessionDeps {
  adapters: StoreAdapter[];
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

  return {
    search(query) {
      current?.abort();
      const controller = (current = new AbortController());
      const searchId = ++lastId;
      const settings = deps.getSettings();

      for (const adapter of deps.adapters) {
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
        void runStoreSearch(adapter, query, driver, {
          timeoutMs: settings.timeoutMs,
          signal: controller.signal,
          parse: deps.parse,
        }).then((outcome) => {
          if (outcome && !controller.signal.aborted) deps.emit({ searchId, storeId, ...outcome });
        });
      }
      return searchId;
    },
  };
}
