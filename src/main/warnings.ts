/** The start of an address: a scheme, also with its slashes encoded or escaped, or anything with a query. */
const ADDRESS = /(?:[a-z][a-z\d+.-]*(?::|%(?:25)*3A)(?:\\?\/|%(?:25)*2F){2}|[^\s?]*\?\S*=).*?( with error: ERR_[A-Z_]+)?$/gim;
const MAX_TEXT = 5000;

/**
 * `text` without addresses. Each goes with the rest of its line: a phrase in it may hold spaces and quotes, so nothing
 * tells for sure where it ends. Only the reason Electron gives after one stays.
 */
export const withoutAddresses = (text: string): string => text.slice(0, MAX_TEXT).replace(ADDRESS, '(adres)$1');

/**
 * Prints each warning of the process without addresses. Electron makes one with the whole address, and so with the phrase,
 * whenever a page does not open, and one with the stack of every failure nobody caught. Call before any page opens.
 */
export function shortenWarnings(): void {
  // Node's own printing is a listener like any other.
  process.removeAllListeners('warning');
  process.on('warning', ({ name, code, message }: Error & { code?: string }) =>
    console.error(`ostrzeżenie: ${[name, code].filter(Boolean).join(' ')}: ${withoutAddresses(message)}`),
  );
}
