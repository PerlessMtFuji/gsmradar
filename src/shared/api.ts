import type { Lexicon, Settings, StoreUpdate } from './types';

export interface StoreInfo {
  id: string;
  name: string;
}

/** What the main window may ask the main process to do (exposed as `window.api`). */
export interface Api {
  /** Starts a search across all enabled stores, cancelling the previous one. Resolves to the search id. */
  search(query: string): Promise<number>;
  onStoreUpdate(cb: (u: StoreUpdate) => void): void;
  getStores(): Promise<StoreInfo[]>;
  getSettings(): Promise<Settings>;
  setSettings(s: Settings): Promise<Settings>;
  getLexicon(): Promise<Lexicon>;
  /** Opens the store's own window, on `url` when given (product page) or where it makes sense for its state. */
  openStore(storeId: string, url?: string): Promise<void>;
  clearSession(storeId: string): Promise<void>;
  openLexiconFile(): Promise<void>;
}

export const CHANNELS = {
  search: 'search',
  storeUpdate: 'store-update',
  getStores: 'get-stores',
  getSettings: 'get-settings',
  setSettings: 'set-settings',
  getLexicon: 'get-lexicon',
  openStore: 'open-store',
  clearSession: 'clear-session',
  openLexiconFile: 'open-lexicon-file',
} as const;
