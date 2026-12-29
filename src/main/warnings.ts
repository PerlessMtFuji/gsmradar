/**
 * Prints only the name and the code of each warning of the process. Electron makes one with the whole address, and so with
 * the phrase, whenever a page does not open. Call before any page does.
 */
export function shortenWarnings(): void {
  // Node's own printing is a listener like any other.
  process.removeAllListeners('warning');
  process.on('warning', ({ name, code }: Error & { code?: string }) => console.error(`ostrzeżenie: ${[name, code].filter(Boolean).join(' ')}`));
}
