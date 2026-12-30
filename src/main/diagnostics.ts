// The files that help to repair the reading of a store. The folder may be synchronised or passed on, and it stays after
// the program is uninstalled, so what the user searched for never gets in, nor what a page says; names in the code of a
// page do (see pageReport.ts).
import { app, BrowserWindow, dialog, session, shell } from 'electron';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { diagnosticsPath, isOldPage, isReport, keptLog, MAX_REPORTS, newestReport, spareReports, TIMEOUT_LOG, timeoutLogLine } from '../core/diagnostics';
import { pageReport, withoutNames } from '../core/pageReport';
import type { TimeoutReport } from '../core/runner';
import { MSG_DIAGNOSTICS_WARNING } from '../core/teachFlow';
import type { SavedReport } from '../shared/report';
import { parseHtml } from './electronDriver';
import { dataFile, readJson, writeJson } from './settings';

const PREVIEW_LINES = 15;
const MSG_NOT_SAVED = 'Nie udało się zapisać pliku.';
const SAVE = 'Zapisz';
const SAVE_BARE = 'Zapisz bez nazw';
const SHOW = 'Pokaż całość';
const CANCEL = 'Anuluj';

/** Remembers that the user wants to keep the pages saved by older versions. */
const OLD_PAGES = 'old-pages.json';
const REMOVE_PAGES = 'Usuń';
const KEEP_PAGES = 'Zostaw';
const LATER = 'Zapytaj później';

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
export const lastDiagnostics = (): SavedReport | null => newestReport(savedFiles());

/** What a saved report says; null for any other file, whole pages of older versions included, and when it is gone. */
export function readReport(name: string): string | null {
  if (!isReport(name) || isOldPage(name)) return null;
  try {
    return readFileSync(join(diagnosticsDir(), name), 'utf8');
  } catch {
    return null;
  }
}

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

/**
 * Asks once whether to remove the whole pages versions up to 1.0.2 saved, which may hold the user's data; closing the
 * question puts it off until the next start. The program goes on whatever happens.
 */
export async function askAboutOldPages(win: BrowserWindow): Promise<void> {
  try {
    const pages = savedFiles().filter(isOldPage);
    if (pages.length === 0 || (readJson(dataFile(OLD_PAGES)) as { keep?: unknown } | null | undefined)?.keep === true) return;
    const buttons = [REMOVE_PAGES, KEEP_PAGES, LATER];
    const { response } = await dialog.showMessageBox(win, {
      type: 'question',
      buttons,
      defaultId: buttons.indexOf(LATER),
      cancelId: buttons.indexOf(LATER),
      message: 'Usunąć stare zapisy stron hurtowni?',
      detail: `Starsza wersja programu zapisała w folderze Dokumenty\\GSMRadar\\diagnostyka całe strony (plików: ${pages.length}). Mogą być w nich Twoje dane z hurtowni. Program już ich nie potrzebuje.`,
    });
    if (response === buttons.indexOf(REMOVE_PAGES)) removeFiles(pages);
    else if (response === buttons.indexOf(KEEP_PAGES)) writeJson(dataFile(OLD_PAGES), { keep: true });
  } catch {
    // Asked again at the next start.
    console.error('nie zapytano o stare zapisy stron');
  }
}

/** Reports being looked at, by address. */
const shownReports = new Map<string, string>();
let previewSession: Electron.Session | undefined;
let previews = 0;

/** Shows a whole report as plain text and resolves once its window is closed. Nothing runs there and nothing leaves it. */
async function showReport(parent: Electron.BaseWindow, text: string): Promise<void> {
  if (!previewSession) {
    // In memory only, and every address in it is answered here.
    previewSession = session.fromPartition('report-preview');
    // The security check answers for every address in each new session.
    if (previewSession.protocol.isProtocolHandled('https')) previewSession.protocol.unhandle('https');
    previewSession.protocol.handle('https', ({ url }) => {
      const report = shownReports.get(url);
      return new Response(report ?? '', { status: report === undefined ? 404 : 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    });
  }
  previews += 1;
  const address = `https://raport.invalid/${previews}`;
  shownReports.set(address, text);
  const win = new BrowserWindow({
    parent,
    width: 900,
    height: 700,
    title: 'Cały opis strony',
    webPreferences: { session: previewSession, sandbox: true, javascript: false },
  });
  win.setMenu(null);
  // The text has no title of its own, and the address would take its place.
  win.on('page-title-updated', (e) => e.preventDefault());
  const closed = new Promise<void>((resolve) => win.once('closed', () => resolve()));
  win.webContents.loadURL(address).catch(() => undefined);
  await closed;
  shownReports.delete(address);
}

/** The error may hold an address or a path, so it is left out. */
export const notSaved = (): void => console.error('nie zapisano diagnostyki');

/**
 * Describes the page shown in `wc`, lets the user look at the description and, when they agree, saves exactly that one, or
 * the same without the names in it, to the diagnostics folder and shows the file, or says that it could not be saved.
 */
export async function saveForDiagnostics(win: Electron.BaseWindow, storeId: string, wc: Electron.WebContents): Promise<void> {
  // Both at once: the page may go elsewhere at any moment.
  const { html, url } = (await wc.executeJavaScript('({ html: document.documentElement.outerHTML, url: location.href })')) as { html: string; url: string };
  const now = new Date();
  const report = pageReport(parseHtml(html, url), { storeId, url, now });
  const textOf = (r: typeof report): string => `${JSON.stringify(r, null, 2)}\n`;
  const text = textOf(report);
  const buttons = [SAVE, SAVE_BARE, SHOW, CANCEL];
  const ask = (): Promise<Electron.MessageBoxReturnValue> => dialog.showMessageBox(win, {
    type: 'question',
    buttons,
    defaultId: buttons.indexOf(CANCEL),
    cancelId: buttons.indexOf(CANCEL),
    message: MSG_DIAGNOSTICS_WARNING,
    detail: `Strona: ${report.host}\nElementy: ${report.elements}\n\n${text.split('\n').slice(0, PREVIEW_LINES).join('\n')}\n…`,
  });
  let choice = buttons[(await ask()).response];
  while (choice === SHOW) {
    await showReport(win, text);
    if (win.isDestroyed()) return;
    choice = buttons[(await ask()).response];
  }
  if (choice !== SAVE && choice !== SAVE_BARE) return;
  const dir = diagnosticsDir();
  const file = diagnosticsPath(dir, storeId, now);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, choice === SAVE ? text : textOf(withoutNames(report)), 'utf8');
  } catch {
    notSaved();
    await dialog.showMessageBox(win, { type: 'warning', buttons: ['OK'], defaultId: 0, cancelId: 0, message: MSG_NOT_SAVED });
    return;
  }
  // The new one does not count: it stays even when the clock was set back.
  removeFiles(spareReports(savedFiles().filter((name) => name !== basename(file)), MAX_REPORTS - 1));
  shell.showItemInFolder(file);
}
