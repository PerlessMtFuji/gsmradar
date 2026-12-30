// The files that help to repair the reading of a store. The folder may be synchronised or passed on, and it stays after
// the program is uninstalled, so what the user searched for never gets in, nor what a page says; names in the code of a
// page do (see pageReport.ts).
import { app, dialog, shell } from 'electron';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { diagnosticsPath, isReport, keptLog, MAX_REPORTS, spareReports, TIMEOUT_LOG, timeoutLogLine } from '../core/diagnostics';
import { pageReport } from '../core/pageReport';
import type { TimeoutReport } from '../core/runner';
import { MSG_DIAGNOSTICS_WARNING } from '../core/teachFlow';
import { parseHtml } from './electronDriver';

const PREVIEW_LINES = 15;
const MSG_NOT_SAVED = 'Nie udało się zapisać pliku.';

/** Kept outside AppData on purpose: both the user and the adapter author must find these files. */
const diagnosticsDir = (): string => join(app.getPath('documents'), 'GSMRadar', 'diagnostyka');
const logFile = (): string => join(diagnosticsDir(), TIMEOUT_LOG);

/** The program's own files there; whatever else the folder holds is the user's. */
function savedFiles(): string[] {
  try {
    const files = readdirSync(diagnosticsDir(), { withFileTypes: true }).filter((entry) => entry.isFile());
    return files.map((file) => file.name).filter((name) => name === TIMEOUT_LOG || isReport(name));
  } catch {
    return []; // nothing was ever saved
  }
}

/** Removes the files and returns how many are gone; one that is open somewhere stays until the next time. */
function removeFiles(names: string[]): number {
  let removed = 0;
  for (const name of names) {
    try {
      rmSync(join(diagnosticsDir(), name));
      removed += 1;
    } catch {
      // Counted as still there.
    }
  }
  return removed;
}

export const countDiagnostics = (): number => savedFiles().length;
export const clearDiagnostics = (): number => removeFiles(savedFiles());

function readLog(): string {
  try {
    return readFileSync(logFile(), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return '';
    throw e;
  }
}

/** Adds a search that ran out of time to the timeout log. */
export function logTimeout(r: TimeoutReport): void {
  mkdirSync(diagnosticsDir(), { recursive: true });
  writeFileSync(logFile(), keptLog(readLog() + timeoutLogLine(r, new Date())), 'utf8');
  removeFiles(spareReports(savedFiles(), MAX_REPORTS));
}

/** Rids the log of the phrases and addresses that versions up to 1.0.2 wrote there. The program starts whatever happens. */
export function dropOldLogLines(): void {
  try {
    const log = readLog();
    const kept = keptLog(log);
    if (kept === log) return;
    if (kept === '') rmSync(logFile());
    else writeFileSync(logFile(), kept, 'utf8');
  } catch {
    // The next line written to the log, or the next start, does it.
  }
}

/** The error may hold an address or a path, so it is left out. */
export const notSaved = (): void => console.error('nie zapisano diagnostyki');

/**
 * Describes the page shown in `wc`, lets the user look at the description and, when they agree, saves exactly that one to
 * the diagnostics folder and shows the file, or says that it could not be saved.
 */
export async function saveForDiagnostics(win: Electron.BaseWindow, storeId: string, wc: Electron.WebContents): Promise<void> {
  // Both at once: the page may go elsewhere at any moment.
  const { html, url } = (await wc.executeJavaScript('({ html: document.documentElement.outerHTML, url: location.href })')) as { html: string; url: string };
  const now = new Date();
  const report = pageReport(parseHtml(html, url), { storeId, url, now });
  const text = `${JSON.stringify(report, null, 2)}\n`;
  const { response } = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: ['Zapisz', 'Anuluj'],
    defaultId: 1,
    cancelId: 1,
    message: MSG_DIAGNOSTICS_WARNING,
    detail: `Strona: ${report.host}\nElementy: ${report.elements}\n\n${text.split('\n').slice(0, PREVIEW_LINES).join('\n')}\n…`,
  });
  if (response !== 0) return;
  const dir = diagnosticsDir();
  const file = diagnosticsPath(dir, storeId, now);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, text, 'utf8');
  } catch {
    notSaved();
    await dialog.showMessageBox(win, { type: 'warning', buttons: ['OK'], defaultId: 0, cancelId: 0, message: MSG_NOT_SAVED });
    return;
  }
  // The new one does not count: it stays even when the clock was set back.
  removeFiles(spareReports(savedFiles().filter((name) => name !== basename(file)), MAX_REPORTS - 1));
  shell.showItemInFolder(file);
}
