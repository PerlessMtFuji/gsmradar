import type { PageLang } from '../shared/types';

const STORE_PARTITION = 'persist:store-';

/** The name of the store's own persistent session. */
export const storePartition = (storeId: string): string => `${STORE_PARTITION}${storeId}`;

/** The store a session belongs to; null for any other session (the wizard's temporary guest pages). */
export function storeIdOfPartition(partition: string): string | null {
  return partition.startsWith(STORE_PARTITION) ? partition.slice(STORE_PARTITION.length) : null;
}

/**
 * The languages a store's pages are asked for, as Electron's `setUserAgent` takes them: an ordered list of
 * codes without q-values, which Electron adds itself ("pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7" on the wire). It is fixed per store and never follows the system:
 * shops pick their language, currency and addresses from it (magboss.pl sends an English browser to /en/
 * with prices in EUR), and a store must read the same on every computer. Polish unless pinned to English.
 */
export function acceptLanguage(lang: PageLang | undefined): string {
  return lang === 'en' ? 'en-US,en' : 'pl-PL,pl,en-US,en';
}
