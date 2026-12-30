// The files of the diagnostics folder, in a temporary one: the real Documents folder is never touched.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let documents = '';
let userData = '';
const showItemInFolder = vi.fn();
const showMessageBox = vi.fn(async (..._args: unknown[]) => ({ response: 0 }));
type Serve = (request: { url: string }) => Response;
let serve: Serve | undefined;
const partitions: string[] = [];
/** Windows that show a whole report. */
const previews: Preview[] = [];
class Preview extends EventEmitter {
  address = '';
  webContents = { loadURL: async (url: string): Promise<void> => void (this.address = url) };
  constructor(readonly options: Electron.BrowserWindowConstructorOptions) {
    super();
    previews.push(this);
  }
  setMenu(): void {}
}
vi.mock('electron', () => ({
  app: { getPath: (name: string) => (name === 'documents' ? documents : userData) },
  dialog: { showMessageBox },
  shell: { showItemInFolder },
  BrowserWindow: Preview,
  WebContentsView: class {},
  session: {
    fromPartition: (name: string) => {
      partitions.push(name);
      return { protocol: { isProtocolHandled: () => false, handle: (_scheme: string, answer: Serve) => void (serve = answer) } };
    },
  },
}));

const { askAboutOldPages, clearDiagnostics, countDiagnostics, dropOldLogLines, logTimeout, saveForDiagnostics } = await import('../../src/main/diagnostics');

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
  userData = mkdtempSync(join(tmpdir(), 'gsmradar-dane-'));
  previews.length = 0;
  showItemInFolder.mockClear();
  showMessageBox.mockReset().mockResolvedValue({ response: 0 });
});
afterEach(() => {
  for (const dir of [documents, userData]) rmSync(dir, { recursive: true, force: true });
});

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
  let gone = false;
  const win = { isDestroyed: () => gone } as Electron.BaseWindow;
  beforeEach(() => void (gone = false));
  const pageOf = (html: string) =>
    ({ executeJavaScript: vi.fn(async () => ({ html, url: 'https://sklep.pl/szukaj?q=lcd' })) }) as unknown as Electron.WebContents;

  it('shows what it is about to save and saves just that', async () => {
    const wc = pageOf('<p>Jan Kowalski</p>');
    await saveForDiagnostics(win, 'u-sklep-pl', wc);
    const [parent, question] = showMessageBox.mock.calls[0] as [unknown, Electron.MessageBoxOptions];
    expect(parent).toBe(win);
    expect(question).toMatchObject({
      buttons: ['Zapisz', 'Zapisz bez nazw', 'Pokaż całość', 'Anuluj'],
      cancelId: 3,
      defaultId: 3,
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
    showMessageBox.mockResolvedValueOnce({ response: 3 });
    await saveForDiagnostics(win, 'u-sklep-pl', pageOf('<p>x</p>'));
    expect(readdirSync(documents)).toEqual([]);
    expect(showItemInFolder).not.toHaveBeenCalled();
  });

  it('saves it without the names in the code of the page when the user prefers', async () => {
    showMessageBox.mockResolvedValueOnce({ response: 1 });
    await saveForDiagnostics(win, 'u-sklep-pl', pageOf('<p id="jan-kowalski" class="cena">x</p>'));
    const [name = ''] = files();
    expect(read(name)).not.toMatch(/jan-kowalski|cena/);
    expect(JSON.parse(read(name))).toMatchObject({ host: 'sklep.pl', elements: 4 });
  });

  it('shows the whole report in a window that runs nothing and reaches no site, then asks again', async () => {
    showMessageBox.mockResolvedValueOnce({ response: 2 });
    const wc = pageOf(`<p id="jan-kowalski">x</p>${'<i></i>'.repeat(50)}`);
    const saving = saveForDiagnostics(win, 'u-sklep-pl', wc);
    await vi.waitFor(() => expect(previews).toHaveLength(1));
    const [preview] = previews;
    expect(preview!.options).toMatchObject({ parent: win, webPreferences: { sandbox: true, javascript: false } });
    // Kept in memory only.
    expect(partitions.at(-1)).not.toMatch(/^persist:/);
    const answer = serve!({ url: preview!.address });
    expect(answer.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    const shown = await answer.text();
    expect(serve!({ url: 'https://obcy.example/' }).status).toBe(404);
    expect(showMessageBox).toHaveBeenCalledTimes(1);
    expect(readdirSync(documents)).toEqual([]);

    preview!.emit('closed');
    await saving;
    expect(showMessageBox).toHaveBeenCalledTimes(2);
    expect(showMessageBox.mock.calls[1]).toEqual(showMessageBox.mock.calls[0]);
    expect(read(files()[0]!)).toBe(shown);
    expect(shown).toContain('jan-kowalski');
    // The page was read once: what was looked at is what was saved.
    expect(wc.executeJavaScript).toHaveBeenCalledTimes(1);
    expect(serve!({ url: preview!.address }).status).toBe(404);
  });

  it('asks nothing more once the window is gone', async () => {
    showMessageBox.mockResolvedValueOnce({ response: 2 });
    const saving = saveForDiagnostics(win, 'u-sklep-pl', pageOf('<p>x</p>'));
    await vi.waitFor(() => expect(previews).toHaveLength(1));
    gone = true;
    previews[0]!.emit('closed');
    await saving;
    expect(showMessageBox).toHaveBeenCalledTimes(1);
    expect(readdirSync(documents)).toEqual([]);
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

describe('askAboutOldPages', () => {
  const win = {} as Electron.BrowserWindow;
  const [REMOVE, KEEP, LATER] = [0, 1, 2];
  const answer = (response: number): unknown => showMessageBox.mockResolvedValue({ response });

  it('says nothing when there are none', async () => {
    await askAboutOldPages(win);
    put(report(1));
    put('faktura.html');
    await askAboutOldPages(win);
    expect(showMessageBox).not.toHaveBeenCalled();
  });

  it('removes the pages, and nothing else, when the user agrees', async () => {
    for (const name of [report(1), report(2, 'html'), report(3, 'html'), 'faktura.html', LOG]) put(name);
    answer(REMOVE);
    await askAboutOldPages(win);
    expect(showMessageBox.mock.calls).toEqual([[win, {
      type: 'question',
      buttons: ['Usuń', 'Zostaw', 'Zapytaj później'],
      defaultId: LATER,
      cancelId: LATER,
      message: 'Usunąć stare zapisy stron hurtowni?',
      detail: 'Starsza wersja programu zapisała w folderze Dokumenty\\GSMRadar\\diagnostyka całe strony (plików: 2). Mogą być w nich Twoje dane z hurtowni. Program już ich nie potrzebuje.',
    }]]);
    expect(files()).toEqual(['faktura.html', report(1), LOG]);
    await askAboutOldPages(win);
    expect(showMessageBox).toHaveBeenCalledTimes(1);
  });

  it('asks no more once they are to stay, and again when put off', async () => {
    put(report(1, 'html'));
    answer(LATER);
    await askAboutOldPages(win);
    expect(readdirSync(userData)).toEqual([]);
    answer(KEEP);
    await askAboutOldPages(win);
    await askAboutOldPages(win);
    expect(showMessageBox).toHaveBeenCalledTimes(2);
    expect(files()).toEqual([report(1, 'html')]);
  });

  it('never stops the program', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    put(report(1, 'html'));
    showMessageBox.mockRejectedValue(new Error('brak okna'));
    await expect(askAboutOldPages(win)).resolves.toBeUndefined();
    answer(KEEP);
    rmSync(userData, { recursive: true });
    writeFileSync(userData, 'nie folder');
    await expect(askAboutOldPages(win)).resolves.toBeUndefined();
    log.mockRestore();
  });
});
