// Version 1.0.1 and older kept cookies unencrypted. Chromium encrypts such a cookie only when it is next
// saved, so at the start of the program every one still found on the disk is saved again.
import { existsSync, readdirSync } from 'node:fs';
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

/** Reads the database itself: a session whose database could not be read just seems to have no cookies. */
export function hasPlainCookies(file: string): boolean {
  if (!existsSync(file)) return false;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db.prepare("SELECT 1 FROM cookies WHERE value <> '' LIMIT 1").get() !== undefined;
  } finally {
    db.close();
  }
}

/** Saves all lasting cookies of one session again, each exactly as it was; no store page may use the session meanwhile. */
export async function saveCookiesAgain(send: Send): Promise<void> {
  const { cookies } = (await send('Network.getAllCookies')) as { cookies: DevToolsCookie[] };
  for (const { size, session, domain, ...rest } of cookies) {
    if (session) continue;
    try {
      // Saved again, it would lose those bytes; better unencrypted than changed.
      if (size !== Buffer.byteLength(rest.name + rest.value)) throw new Error('znaki spoza UTF-8');
      const { success } = (await send('Network.setCookie', {
        ...rest,
        // An https address would make the cookie Secure.
        url: `${rest.secure ? 'https' : 'http'}://${domain.replace(/^\./, '')}/`,
        // Naming the domain would open a host-only cookie to subdomains.
        ...(domain.startsWith('.') ? { domain } : {}),
      })) as { success: boolean };
      if (!success) throw new Error('odmowa');
    } catch (e) {
      console.error(`nie zapisano ponownie ciasteczka ${rest.name}`, e);
    }
  }
}

/**
 * Hands `open` every store whose saved session holds unencrypted cookies, also stores no longer on the list. What
 * fails is tried again at the next start. Call before any store session is used. Never throws.
 */
export async function encryptSavedCookies(profile: string, open: (storeId: string) => Promise<void>): Promise<void> {
  const partitions = join(profile, 'Partitions');
  const failed = (e: unknown): void => console.error('nie zaszyfrowano ciasteczek hurtowni', e);
  try {
    if (!existsSync(partitions)) return;
    const ids = readdirSync(partitions).filter((name) => {
      if (!name.startsWith(STORE_DIR)) return false;
      try {
        return hasPlainCookies(join(partitions, name, 'Network', 'Cookies'));
      } catch (e) {
        failed(e);
        return false;
      }
    });
    await Promise.all(ids.map((name) => open(name.slice(STORE_DIR.length)).catch(failed)));
  } catch (e) {
    failed(e);
  }
}
