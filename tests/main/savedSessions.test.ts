// What main() does with the saved logins at its start, on a made-up Electron and a real profile folder.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let profile = '';
const showMessageBox = vi.fn();
const withCookieTools = vi.fn(async (_id: string) => undefined);

vi.mock('electron', () => ({
  app: { getPath: () => profile },
  BrowserWindow: class {},
  dialog: { showMessageBox },
  Menu: {},
  session: {},
  WebContentsView: class {},
}));
vi.mock('../../src/main/electronDriver', async (original) => ({ ...(await original<object>()), withCookieTools }));

const { createProgramCleaner } = await import('../../src/main/programCleaner');
const { prepareSavedSessions } = await import('../../src/main/savedSessions');

const MEMORY = 'cookie-migration.json';
const PENDING = 'pending-clears.json';
const folder = (id: string): string => join(profile, 'Partitions', `store-${id}`);
const saved = (name: string): unknown => JSON.parse(readFileSync(join(profile, name), 'utf8'));
const write = (name: string, value: unknown): void => writeFileSync(join(profile, name), typeof value === 'string' ? value : JSON.stringify(value));
function plain(id: string): void {
  mkdirSync(join(folder(id), 'Network'), { recursive: true });
  const db = new DatabaseSync(join(folder(id), 'Network', 'Cookies'));
  db.exec("CREATE TABLE cookies (value TEXT); INSERT INTO cookies VALUES ('v')");
  db.close();
}
const NAMES = new Map([['gsmok', 'GSMOK'], ['u-elgar-pl', 'Elgar']]);
const start = async (encrypt = true): Promise<ReturnType<typeof createProgramCleaner>> => {
  const cleaner = createProgramCleaner(() => undefined);
  await prepareSavedSessions(cleaner, (id) => NAMES.get(id), encrypt);
  return cleaner;
};

beforeEach(() => {
  profile = mkdtempSync(join(tmpdir(), 'gsmradar-test-'));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  showMessageBox.mockReset().mockResolvedValue({ response: 1 });
  withCookieTools.mockClear();
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(profile, { recursive: true, force: true });
});

it('finishes the clearing first, and never opens what it removed', async () => {
  for (const id of ['gsmok', 'u-elgar-pl']) plain(id);
  write(PENDING, ['gsmok']);
  await start();
  expect(existsSync(folder('gsmok'))).toBe(false);
  expect(withCookieTools.mock.calls.map(([id]) => id)).toEqual(['u-elgar-pl']);
  expect([saved(MEMORY), saved(PENDING)]).toEqual([{ tried: ['u-elgar-pl'], kept: [] }, []]);
  expect(showMessageBox).not.toHaveBeenCalled();
});

it('only finishes the clearing when the cookies are not to be encrypted', async () => {
  for (const id of ['gsmok', 'u-elgar-pl']) plain(id);
  write(PENDING, ['gsmok']);
  await start(false);
  expect([existsSync(folder('gsmok')), existsSync(join(profile, MEMORY))]).toEqual([false, false]);
  expect(withCookieTools).not.toHaveBeenCalled();
});

it('asks one question about all stuck stores, and no more once they are to be left', async () => {
  const ids = ['gsmok', 'u-elgar-pl', 'u-dawna-pl'];
  ids.forEach(plain);
  write(MEMORY, { tried: ids, kept: [] });
  await start();
  expect(showMessageBox.mock.calls).toEqual([[
    {
      type: 'warning',
      buttons: ['Usuń te logowania', 'Zostaw', 'Zapytaj później'],
      defaultId: 2,
      cancelId: 2,
      message: 'Logowania do GSMOK, dawna-pl, Elgar są zapisane na dysku bez szyfrowania i nie udało się tego naprawić.',
    },
  ]]);
  expect(ids.map((id) => existsSync(folder(id)))).toEqual([true, true, true]);
  expect(saved(MEMORY)).toEqual({ tried: [], kept: expect.arrayContaining(ids) });
  await start();
  expect(showMessageBox).toHaveBeenCalledTimes(1);
});

it('takes a closed question for no decision: nothing is lost, and it asks at every start until the cookies are encrypted', async () => {
  plain('gsmok');
  write(MEMORY, { tried: ['gsmok'], kept: [] });
  showMessageBox.mockImplementation(async ({ cancelId }: { cancelId: number }) => ({ response: cancelId }));
  for (const times of [1, 2]) {
    await start();
    expect(showMessageBox).toHaveBeenCalledTimes(times);
    expect([existsSync(folder('gsmok')), saved(MEMORY)]).toEqual([true, { tried: ['gsmok'], kept: [] }]);
    // Tried again meanwhile, or the question would never end.
    expect(withCookieTools).toHaveBeenCalledTimes(times);
  }
  const db = new DatabaseSync(join(folder('gsmok'), 'Network', 'Cookies'));
  db.exec("UPDATE cookies SET value = ''");
  db.close();
  await start();
  expect(showMessageBox).toHaveBeenCalledTimes(2);
  expect(saved(MEMORY)).toEqual({ tried: [], kept: [] });
});

it('says of a database it could not read only that, in the same question', async () => {
  for (const id of ['gsmok', 'u-elgar-pl', 'u-dawna-pl']) plain(id);
  for (const id of ['gsmok', 'u-dawna-pl']) writeFileSync(join(folder(id), 'Network', 'Cookies'), 'nie baza '.repeat(200));
  write(MEMORY, { tried: ['gsmok', 'u-dawna-pl'], kept: [] });
  await start();
  const unknown = 'Nie udało się sprawdzić, czy logowania do GSMOK, dawna-pl są zapisane na dysku z szyfrowaniem.';
  expect(showMessageBox.mock.calls.map(([o]) => o)).toEqual([{ type: 'warning', buttons: ['Usuń te logowania', 'Zostaw', 'Zapytaj później'], defaultId: 2, cancelId: 2, message: unknown }]);

  write(MEMORY, { tried: ['gsmok', 'u-dawna-pl', 'u-elgar-pl'], kept: [] });
  await start();
  expect(showMessageBox).toHaveBeenCalledTimes(2);
  expect(showMessageBox.mock.lastCall?.[0].message).toBe(
    `Logowania do Elgar są zapisane na dysku bez szyfrowania i nie udało się tego naprawić. ${unknown}`,
  );
});

it('remembers between starts what is still to be written anew', async () => {
  plain('gsmok');
  const db = new DatabaseSync(join(folder('gsmok'), 'Network', 'Cookies'));
  db.exec("UPDATE cookies SET value = ''; BEGIN; ");
  db.prepare('SELECT * FROM cookies').iterate().next();
  await start();
  expect(saved(MEMORY)).toEqual({ tried: [], kept: [], vacuum: ['gsmok'] });
  db.close();
  await start();
  expect(saved(MEMORY)).toEqual({ tried: [], kept: [] });
});

it('removes the sessions the user gives up, and only those', async () => {
  for (const id of ['gsmok', 'u-elgar-pl']) plain(id);
  write(MEMORY, { tried: ['gsmok'], kept: [] });
  showMessageBox.mockResolvedValue({ response: 0 });
  const cleaner = await start();
  expect([existsSync(folder('gsmok')), existsSync(folder('u-elgar-pl')), cleaner.busy('gsmok')]).toEqual([false, true, false]);
  expect([saved(MEMORY), saved(PENDING)]).toEqual([{ tried: ['u-elgar-pl'], kept: [] }, []]);
  expect(showMessageBox).toHaveBeenCalledTimes(1);
});

it.each(['{"tried": [', '7', '{"tried": "gsmok"}', '{"tried": ["gsmok"], "kept": null}'])('starts with a damaged memory (%s) as if there were none', async (text) => {
  plain('gsmok');
  write(MEMORY, text);
  await start();
  expect(showMessageBox).not.toHaveBeenCalled();
  expect(saved(MEMORY)).toEqual({ tried: ['gsmok'], kept: [] });
});
