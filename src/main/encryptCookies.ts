// Version 1.0.1 and older kept cookies unencrypted. Chromium encrypts such a cookie only when it is next
// saved, so at the start of the program every one still found on the disk is saved again. A database cannot be opened while
// its session is in use, so what came of it is seen only at the next start; cookie-migration.json remembers until then.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

/** Sends a DevTools command to a page of the store's session. Unlike Electron's own cookie API it knows partitioned cookies. */
export type Send = (method: string, params?: object) => Promise<unknown>;

interface DevToolsCookie {
  name: string;
  value: string;
  /** Starts with a dot when subdomains get the cookie too. */
  domain: string;
  path: string;
  secure: boolean;
  session: boolean;
  /** Bytes of the name and value, also of those DevTools leaves out of them because they are not UTF-8. */
  size: number;
}

const STORE_DIR = 'store-';

export type CookieState = 'none' | 'clean' | 'plain' | 'unreadable';

/** Reads the database itself: a session whose database could not be read just seems to have no cookies. */
export function cookieState(file: string): CookieState {
  try {
    if (!statSync(file, { throwIfNoEntry: false })) return 'none';
    // Not read-only: after a crash the database must first be put back from its journal.
    const db = new DatabaseSync(file);
    try {
      return db.prepare("SELECT 1 FROM cookies WHERE value <> '' LIMIT 1").get() === undefined ? 'clean' : 'plain';
    } finally {
      db.close();
    }
  } catch (e) {
    console.error('nie odczytano bazy ciasteczek hurtowni', e);
    return 'unreadable';
  }
}

/** Writes the database anew, without what is left of replaced values in its free parts and in the journals beside it. */
function dropOldValues(file: string): void {
  const db = new DatabaseSync(file);
  try {
    // Leaves no write-ahead log; the other journal goes away with VACUUM itself.
    db.exec('PRAGMA journal_mode = DELETE; VACUUM');
  } finally {
    db.close();
  }
}

/** Saves all lasting cookies of one session again, each exactly as it was; no store page may use the session meanwhile. */
export async function saveCookiesAgain(send: Send): Promise<void> {
  const { cookies } = (await send('Network.getAllCookies')) as { cookies: DevToolsCookie[] };
  let failed = 0;
  for (const { size, session, domain, ...rest } of cookies) {
    if (session) continue;
    try {
      // Saved again, it would lose those bytes; better unencrypted than changed.
      if (size !== Buffer.byteLength(rest.name + rest.value)) {
        failed += 1;
        continue;
      }
      const { success } = (await send('Network.setCookie', {
        ...rest,
        // An https address would make the cookie Secure.
        url: `${rest.secure ? 'https' : 'http'}://${domain.replace(/^\./, '')}/`,
        // Naming the domain would open a host-only cookie to subdomains.
        ...(domain.startsWith('.') ? { domain } : {}),
      })) as { success: boolean };
      if (!success) failed += 1;
    } catch {
      // The error may quote the cookie.
      failed += 1;
    }
  }
  if (failed > 0) console.error(`nie zapisano ponownie ciasteczek: ${failed}`);
}

/** Stores by id. `tried`: handed to `open`, or still with old values in the database; `kept`: the user knows and wants no question. */
export interface MigrationMemory {
  tried: string[];
  kept: string[];
}
export interface MigrationFile {
  /** undefined when nothing has been written down yet. */
  read(): MigrationMemory | undefined;
  save(memory: MigrationMemory): void;
}
export interface MigrationHelp {
  /** Its session waits to be cleared: not to be touched. */
  busy?(storeId: string): boolean;
  /** Asks the user about the stuck stores before any session is opened; false once their sessions are given up. */
  keep?(stuck: string[]): Promise<boolean>;
}

const databaseOf = (partitions: string, storeId: string): string => join(partitions, STORE_DIR + storeId, 'Network', 'Cookies');

/**
 * Hands `open` every store whose saved session holds unencrypted cookies, also stores no longer on the list. One still not
 * encrypted at the next start is `stuck`; the kept ones are tried again quietly. Call before any store session is used.
 * Never throws.
 */
export async function encryptSavedCookies(
  profile: string,
  open: (storeId: string) => Promise<void>,
  file: MigrationFile,
  { busy = () => false, keep }: MigrationHelp = {},
): Promise<{ stuck: string[] }> {
  const stuck: string[] = [];
  const failed = (e: unknown): void => console.error('nie zaszyfrowano ciasteczek hurtowni', e);
  try {
    const before = file.read();
    const tried = new Set(before?.tried);
    const kept = new Set(before?.kept);
    const forget = (id: string): void => {
      tried.delete(id);
      kept.delete(id);
    };
    const save = (): void => {
      try {
        file.save({ tried: [...tried], kept: [...kept] });
      } catch (e) {
        failed(e);
      }
    };
    const partitions = join(profile, 'Partitions');
    const saved = existsSync(partitions) ? readdirSync(partitions).filter((name) => name.startsWith(STORE_DIR)) : [];
    const ids = saved.map((name) => name.slice(STORE_DIR.length));
    for (const id of [...tried, ...kept]) if (!ids.includes(id)) forget(id);

    const toOpen: string[] = [];
    for (const id of ids) {
      if (busy(id)) continue;
      const database = databaseOf(partitions, id);
      const state = cookieState(database);
      if (state === 'none') forget(id);
      else if (state !== 'clean') (tried.has(id) && !kept.has(id) ? stuck : toOpen).push(id);
      // Version 1.0.2 encrypted the cookies but remembered nothing, so with no memory every database is written anew once.
      else if (!before || tried.has(id) || kept.has(id)) {
        try {
          dropOldValues(database);
          forget(id);
        } catch (e) {
          failed(e);
          if (!kept.has(id)) tried.add(id);
        }
      }
    }
    save();

    if (stuck.length > 0 && keep) {
      try {
        const keeps = await keep([...stuck]);
        for (const id of stuck) {
          forget(id);
          if (keeps) kept.add(id);
        }
        save();
      } catch (e) {
        failed(e);
      }
    }

    // Written down first: a start cut off by the attempt counts as one.
    for (const id of toOpen) if (!kept.has(id)) tried.add(id);
    if (toOpen.length > 0) save();
    await Promise.all(toOpen.map((id) => open(id).catch(failed)));
  } catch (e) {
    failed(e);
  }
  return { stuck };
}
