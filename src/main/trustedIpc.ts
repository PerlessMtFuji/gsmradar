// The only place that answers requests of a page. Each channel belongs to one window and one page of the program.
import { ipcMain, type WebContents } from 'electron';
import { isDocument } from './appPages';

/** Whether the main frame of `wc` asks, with the program's page at `address` in it. */
export function isTrusted(e: { sender: unknown; senderFrame: { url: string } | null }, wc: { mainFrame: unknown }, address: string): boolean {
  try {
    return e.sender === wc && e.senderFrame !== null && e.senderFrame === wc.mainFrame && isDocument(e.senderFrame.url, address);
  } catch {
    // A frame that is gone has no address.
    return false;
  }
}

/** Answers `channel` for the page at `address` in `wc`; anybody else gets an error that tells nothing. */
export function trustedHandle(wc: WebContents, address: string, channel: string, fn: (...args: unknown[]) => unknown): void {
  ipcMain.handle(channel, (e, ...args: unknown[]) => {
    if (!isTrusted(e, wc, address)) throw new Error('odmowa');
    return fn(...args);
  });
}
