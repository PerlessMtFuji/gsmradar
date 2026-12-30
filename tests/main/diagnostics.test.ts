// The files of the diagnostics folder, in a temporary one: the real Documents folder is never touched.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let documents = '';
const showItemInFolder = vi.fn();
const showMessageBox = vi.fn(async (..._args: unknown[]) => ({ response: 0 }));
vi.mock('electron', () => ({
  app: { getPath: (name: string) => (name === 'documents' ? documents : '') },
  dialog: { showMessageBox },
  shell: { showItemInFolder },
  BrowserWindow: class {},
  WebContentsView: class {},
  session: {},
}));

const { clearDiagnostics, countDiagnostics, dropOldLogLines, logTimeout, saveForDiagnostics } = await import('../../src/main/diagnostics');

const LOG = 'przekroczenia-czasu.log';
const OLD_LINE = '2026-12-11 10:54:01 | gsmok | „s23” | strona nie otworzyła się w 15 s | wysłano: https://gsmok.pl/?q=s23\n';
const folder = (): string => join(documents, 'GSMRadar', 'diagnostyka');
const put = (name: string, text = 'x'): void => {
  mkdirSync(folder(), { recursive: true });
  writeFileSync(join(folder(), name), text);
};
const files = (): string[] => readdirSync(folder()).sort();
const read = (name: string): string => readFileSync(join(folder(), name), 'utf8');
const report = (i: number, ext = 'json'): string => `gsmok-20260101-0000${String(i).padStart(2, '0')}.${ext}`;

beforeEach(() => {
  documents = mkdtempSync(join(tmpdir(), 'gsmradar-diagnostyka-'));
  showItemInFolder.mockClear();
  showMessageBox.mockClear();
});
afterEach(() => rmSync(documents, { recursive: true, force: true }));

describe('logTimeout', () => {
  it('adds a line, dropping those of older versions', () => {
    put(LOG, OLD_LINE);
    logTimeout({ storeId: 'gsmok', stage: 'start', timeoutMs: 15000 });
    logTimeout({ storeId: 'marcell', stage: 'start', timeoutMs: 15000 });
    expect(read(LOG).split('\n').map((l) => l.split(' | ')[1])).toEqual(['gsmok', 'marcell', undefined]);
  });
  it('keeps the last 500 lines and the last 20 reports', () => {
    put(LOG, 'stara\n'.repeat(700));
    for (let i = 0; i < 25; i += 1) put(report(i, i % 2 ? 'html' : 'json'));
    logTimeout({ storeId: 'gsmok', stage: 'start', timeoutMs: 15000 });
    expect(read(LOG).trimEnd().split('\n')).toHaveLength(500);
    expect(files().filter((f) => f !== LOG)).toEqual(Array.from({ length: 20 }, (_, i) => report(i + 5, (i + 5) % 2 ? 'html' : 'json')));
  });
});

describe('dropOldLogLines', () => {
  it('leaves only lines without phrases and addresses, and no empty file', () => {
    put(LOG, `${OLD_LINE}nowa\n`);
    dropOldLogLines();
    expect(read(LOG)).toBe('nowa\n');
    put(LOG, OLD_LINE);
    dropOldLogLines();
    expect(files()).toEqual([]);
  });
  it('never stops the program: no folder, or a log that cannot be read', () => {
    expect(dropOldLogLines).not.toThrow();
    expect(readdirSync(documents)).toEqual([]);
    mkdirSync(join(folder(), LOG), { recursive: true });
    expect(dropOldLogLines).not.toThrow();
  });
});

describe('countDiagnostics and clearDiagnostics', () => {
  it('agree, and leave files of others alone', () => {
    expect([countDiagnostics(), clearDiagnostics()]).toEqual([0, 0]);
    put(report(1));
    put(report(2, 'html'));
    put(LOG);
    put('faktura.html');
    put('faktura-2026.json');
    mkdirSync(join(folder(), 'gsmok-20260101-000009.json'));
    expect(countDiagnostics()).toBe(3);
    expect(clearDiagnostics()).toBe(3);
    expect(countDiagnostics()).toBe(0);
    expect(files()).toEqual(['faktura-2026.json', 'faktura.html', 'gsmok-20260101-000009.json']);
  });
});

describe('saveForDiagnostics', () => {
  const win = {} as Electron.BaseWindow;
  const pageOf = (html: string) =>
    ({ executeJavaScript: vi.fn(async () => ({ html, url: 'https://sklep.pl/szukaj?q=lcd' })) }) as unknown as Electron.WebContents;

  it('shows what it is about to save and saves just that', async () => {
    const wc = pageOf('<p>Jan Kowalski</p>');
    await saveForDiagnostics(win, 'u-sklep-pl', wc);
    const [parent, question] = showMessageBox.mock.calls[0] as [unknown, Electron.MessageBoxOptions];
    expect(parent).toBe(win);
    expect(question).toMatchObject({
      buttons: ['Zapisz', 'Anuluj'],
      cancelId: 1,
      defaultId: 1,
      message: 'Plik opisuje budowę strony. Teksty i liczby są zamaskowane, ale obejrzyj go przed wysłaniem.',
    });
    expect(question.detail).toContain('sklep.pl\n');
    expect(question.detail).toContain('Elementy: 4\n');
    const [name = ''] = files();
    expect(name).toMatch(/^u-sklep-pl-\d{8}-\d{6}\.json$/);
    const lines = read(name).split('\n');
    expect(question.detail).toContain(lines.slice(0, 15).join('\n'));
    expect(question.detail).not.toContain(lines[15]);
    expect(read(name)).not.toMatch(/Jan|szukaj|https?:/);
    expect(wc.executeJavaScript).toHaveBeenCalledTimes(1);
    expect(showItemInFolder.mock.calls).toEqual([[join(folder(), name)]]);
  });

  it('saves nothing when the user says no', async () => {
    showMessageBox.mockResolvedValueOnce({ response: 1 });
    await saveForDiagnostics(win, 'u-sklep-pl', pageOf('<p>x</p>'));
    expect(readdirSync(documents)).toEqual([]);
    expect(showItemInFolder).not.toHaveBeenCalled();
  });

  it('says when the file could not be saved, and removes no older one', async () => {
    for (let i = 0; i < 20; i += 1) put(report(i));
    const before = files();
    vi.useFakeTimers({ now: new Date(2026, 11, 29, 9, 5, 7), toFake: ['Date'] });
    try {
      // Something else of that name is in the way.
      mkdirSync(join(folder(), 'u-sklep-pl-20261229-090507.json'));
      await saveForDiagnostics(win, 'u-sklep-pl', pageOf('<p>x</p>'));
    } finally {
      vi.useRealTimers();
    }
    expect(showMessageBox.mock.calls.slice(1)).toEqual([[win, expect.objectContaining({ type: 'warning', message: 'Nie udało się zapisać pliku.' })]]);
    expect(files().filter((f) => f.startsWith('gsmok-'))).toEqual(before);
    expect(showItemInFolder).not.toHaveBeenCalled();
  });

  it('keeps 20 reports, the new one always among them', async () => {
    // Saved while the clock was ahead.
    for (let i = 0; i < 20; i += 1) put(`gsmok-29990101-0000${String(i).padStart(2, '0')}.json`);
    await saveForDiagnostics(win, 'u-sklep-pl', pageOf('<p>x</p>'));
    expect(files()).toHaveLength(20);
    expect(files().some((f) => f.startsWith('u-sklep-pl-'))).toBe(true);
  });
});
