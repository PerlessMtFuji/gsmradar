// What the program does with the saved logins at its start; the security check uses the same.
import { app, dialog } from 'electron';
import { withCookieTools } from './electronDriver';
import { encryptSavedCookies, type MigrationFile, saveCookiesAgain } from './encryptCookies';
import { dataFile, readJson, writeJson } from './settings';
import type { StoreCleaner } from './storeCleaner';
import { tellNotCleared } from './storeWindows';

const MEMORY = 'cookie-migration.json';
const REMOVE = 'Usuń te logowania';
const KEEP = 'Zostaw';

const strings = (list: unknown[]): string[] => list.filter((id): id is string => typeof id === 'string');
const memory: MigrationFile = {
  read() {
    const saved = readJson(dataFile(MEMORY)) as { tried?: unknown; kept?: unknown } | null | undefined;
    // A damaged file counts as none: each store gets one more try before the user is asked.
    return Array.isArray(saved?.tried) && Array.isArray(saved.kept) ? { tried: strings(saved.tried), kept: strings(saved.kept) } : undefined;
  },
  save: (next) => writeJson(dataFile(MEMORY), next),
};

/**
 * Ends the clearing an earlier run did not, then encrypts the cookies saved by version 1.0.1 (`encrypt`: only the installed
 * program can). Call before any store session is used. `nameOf` knows the stores on the list. Never throws.
 */
export async function prepareSavedSessions(cleaner: StoreCleaner, nameOf: (id: string) => string | undefined, encrypt: boolean): Promise<void> {
  cleaner.finishPending();
  if (!encrypt) return;
  const keep = async (stuck: string[]): Promise<boolean> => {
    // A store no longer on the list still has an id made of its address.
    const names = stuck.map((id) => nameOf(id) ?? id.replace(/^u-/, ''));
    const buttons = [REMOVE, KEEP];
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      buttons,
      defaultId: buttons.indexOf(KEEP),
      cancelId: buttons.indexOf(KEEP),
      message: `Logowania do ${names.join(', ')} są zapisane na dysku bez szyfrowania i nie udało się tego naprawić.`,
    });
    if (response !== buttons.indexOf(REMOVE)) return true;
    if (!cleaner.removeUnused(stuck)) await tellNotCleared();
    return false;
  };
  await encryptSavedCookies(app.getPath('sessionData'), (id) => withCookieTools(id, saveCookiesAgain), memory, { busy: cleaner.busy, keep });
}
