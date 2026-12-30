// What the program does with the saved logins at its start; the security check uses the same.
import { app, dialog } from 'electron';
import { withCookieTools } from './electronDriver';
import { encryptSavedCookies, type MigrationFile, saveCookiesAgain, type StuckStores } from './encryptCookies';
import { dataFile, readJson, writeJson } from './settings';
import type { StoreCleaner } from './storeCleaner';
import { tellNotCleared } from './storeWindows';

const MEMORY = 'cookie-migration.json';
const REMOVE = 'Usuń te logowania';
const KEEP = 'Zostaw';
const LATER = 'Zapytaj później';

const strings = (list: unknown): string[] => (Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : []);
const memory: MigrationFile = {
  read() {
    const saved = readJson(dataFile(MEMORY)) as { tried?: unknown; kept?: unknown; vacuum?: unknown } | null | undefined;
    // A damaged file counts as none: each store gets one more try before the user is asked.
    if (!Array.isArray(saved?.tried) || !Array.isArray(saved.kept)) return undefined;
    return { tried: strings(saved.tried), kept: strings(saved.kept), vacuum: strings(saved.vacuum) };
  },
  save: (next) => writeJson(dataFile(MEMORY), next),
};

/**
 * Ends the clearing an earlier run did not, then encrypts the cookies saved by version 1.0.1 (`encrypt`: only the installed
 * program can). Call before any store session is used. `nameOf` knows the stores on the list. Never throws.
 */
export async function prepareSavedSessions(cleaner: StoreCleaner, nameOf: (id: string) => string | undefined, encrypt: boolean): Promise<void> {
  cleaner.finishPending((id) => nameOf(id) !== undefined);
  if (!encrypt) return;
  const keep = async ({ plain, unreadable }: StuckStores): Promise<boolean | 'later'> => {
    // A store no longer on the list still has an id made of its address.
    const names = (ids: string[]): string => ids.map((id) => nameOf(id) ?? id.replace(/^u-/, '')).join(', ');
    const said: string[] = [];
    if (plain.length > 0) said.push(`Logowania do ${names(plain)} są zapisane na dysku bez szyfrowania i nie udało się tego naprawić.`);
    if (unreadable.length > 0) said.push(`Nie udało się sprawdzić, czy logowania do ${names(unreadable)} są zapisane na dysku z szyfrowaniem.`);
    const buttons = [REMOVE, KEEP, LATER];
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      buttons,
      defaultId: buttons.indexOf(LATER),
      // Closing the question decides nothing.
      cancelId: buttons.indexOf(LATER),
      message: said.join(' '),
    });
    if (response === buttons.indexOf(KEEP)) return true;
    if (response !== buttons.indexOf(REMOVE)) return 'later';
    if (!cleaner.removeUnused([...plain, ...unreadable])) await tellNotCleared();
    return false;
  };
  await encryptSavedCookies(app.getPath('sessionData'), (id) => withCookieTools(id, saveCookiesAgain), memory, { busy: cleaner.busy, keep });
}
