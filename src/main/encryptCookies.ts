// Version 1.0.1 and older kept cookies unencrypted. Chromium encrypts such a cookie only when it is next
// saved, so at the start of the program every one still found on the disk is saved again. A database cannot be opened while
// its session is in use, so what came of it is seen only at the next start; cookie-migration.json remembers until then.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { isStoreId } from './storeCleaner';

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
  } catch {
    return 'unreadable';
  }
}

const READ_AGAIN_MS = 150;
const READ_AGAIN_FOR_MS = 750;
/** Another program may hold a file for a moment, so what cannot be read is read again; the time is for all the files together. */
async function cookieStates(files: string[]): Promise<CookieState[]> {
  let states = files.map(cookieState);
  const until = Date.now() + READ_AGAIN_FOR_MS;
  while (states.includes('unreadable') && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, READ_AGAIN_MS));
    states = states.map((state, i) => (state === 'unreadable' ? cookieState(files[i]!) : state));
  }
  const unreadable = states.filter((state) => state === 'unreadable').length;
  if (unreadable > 0) console.error(`nie odczytano baz ciasteczek hurtowni: ${unreadable}`);
  return states;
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

/** Stores by id. */
export interface MigrationMemory {
  /** Handed to `open`; what came of it is not known yet. */
  tried: string[];
  /** The user knows and wants no question. */
  kept: string[];
  /** Seen encrypted, but the old values could not be removed from the file yet. */
  vacuum?: string[];
}
/** Stores still not encrypted after a try, and those whose database could not be read to tell. */
export interface StuckStores {
  plain: string[];
  unreadable: string[];
}
export interface MigrationFile {
  /** undefined when nothing has been written down yet. */
  read(): MigrationMemory | undefined;
  save(memory: MigrationMemory): void;
}
export interface MigrationHelp {
  /** Its session waits to be cleared: not to be touched. */
  busy?(storeId: string): boolean;
  /**
   * Asks the user about the stuck stores before any session is opened; false once their sessions are given up, `later` when
   * the user has not decided: the stores are tried again and asked about at the next start.
   */
  keep?(stuck: StuckStores): Promise<boolean | 'later'>;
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
  const stuck: StuckStores = { plain: [], unreadable: [] };
  const allStuck = (): string[] => [...stuck.plain, ...stuck.unreadable];
  const failed = (e: unknown): void => console.error('nie zaszyfrowano ciasteczek hurtowni', e);
  try {
    const before = file.read();
    const tried = new Set(before?.tried);
    const kept = new Set(before?.kept);
    const vacuum = new Set(before?.vacuum);
    const forget = (id: string): void => {
      for (const list of [tried, kept, vacuum]) list.delete(id);
    };
    const save = (): void => {
      try {
        file.save({ tried: [...tried], kept: [...kept], ...(vacuum.size > 0 ? { vacuum: [...vacuum] } : {}) });
      } catch (e) {
        failed(e);
      }
    };
    const partitions = join(profile, 'Partitions');
    const saved = existsSync(partitions) ? readdirSync(partitions).filter((name) => name.startsWith(STORE_DIR)) : [];
    // The program makes no other names; the session of such a folder could be neither opened nor removed.
    const ids = saved.map((name) => name.slice(STORE_DIR.length)).filter(isStoreId);
    for (const id of [...tried, ...kept, ...vacuum]) if (!ids.includes(id)) forget(id);

    const toOpen: string[] = [];
    const free = ids.filter((id) => !busy(id));
    const states = await cookieStates(free.map((id) => databaseOf(partitions, id)));
    for (const [i, id] of free.entries()) {
      const state = states[i]!;
      if (state === 'none') forget(id);
      else if (state === 'clean') {
        // Version 1.0.2 encrypted the cookies but remembered nothing, so with no memory every database is written anew once.
        if (before && !tried.has(id) && !kept.has(id) && !vacuum.has(id)) continue;
        forget(id);
        try {
          dropOldValues(databaseOf(partitions, id));
        } catch (e) {
          failed(e);
          vacuum.add(id);
        }
      } else if (state === 'unreadable' && vacuum.has(id)) {
        // Known to be encrypted: it only waits until the file can be written.
      } else {
        vacuum.delete(id);
        if (tried.has(id) && !kept.has(id)) stuck[state].push(id);
        else toOpen.push(id);
      }
    }
    save();

    if (allStuck().length > 0 && keep) {
      try {
        const keeps = await keep(stuck);
        if (keeps === 'later') toOpen.push(...allStuck());
        else for (const id of allStuck()) {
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
  return { stuck: allStuck() };
}
