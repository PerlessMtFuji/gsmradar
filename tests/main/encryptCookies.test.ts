import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptSavedCookies, hasPlainCookies, saveCookiesAgain, type Send } from '../../src/main/encryptCookies';

const cookie = (over: { name?: string; value?: string; [field: string]: unknown } = {}): object => {
  const c = {
    name: 'sid', value: 'SECRET', domain: 'shop.example', path: '/', expires: 1_900_000_000, httpOnly: true,
    secure: true, session: false, sameSite: 'Lax', priority: 'Medium', sourceScheme: 'Secure', sourcePort: 443, ...over,
  };
  return { size: Buffer.byteLength(c.name + c.value), ...c };
};

/** The part of the DevTools protocol in use; answers `Network.setCookie` with `answer`. */
function devtools(cookies: object[], answer: (c: { name: string }) => unknown = () => ({ success: true })) {
  const saved: Record<string, unknown>[] = [];
  const send: Send = async (method, params) => {
    if (method === 'Network.getAllCookies') return { cookies };
    saved.push(params as Record<string, unknown>);
    return answer(params as { name: string });
  };
  return { send, saved };
}

describe('saveCookiesAgain', () => {
  it('keeps everything the cookie had, its partition included', async () => {
    const partitionKey = { topLevelSite: 'https://shop.example', hasCrossSiteAncestor: false };
    const { send, saved } = devtools([cookie({ partitionKey })]);
    await saveCookiesAgain(send);
    expect(saved).toEqual([{
      name: 'sid', value: 'SECRET', url: 'https://shop.example/', path: '/', expires: 1_900_000_000, httpOnly: true, secure: true,
      sameSite: 'Lax', priority: 'Medium', sourceScheme: 'Secure', sourcePort: 443, partitionKey,
    }]);
  });
  it('names the domain only of a cookie that subdomains get too', async () => {
    const { send, saved } = devtools([cookie(), cookie({ domain: '.shop.example' })]);
    await saveCookiesAgain(send);
    expect(saved.map((c) => c['domain'])).toEqual([undefined, '.shop.example']);
  });
  // DevTools makes every cookie of an https address Secure.
  it('gives a cookie that is not Secure an http address', async () => {
    const { send, saved } = devtools([cookie({ secure: false })]);
    await saveCookiesAgain(send);
    expect(saved[0]).toMatchObject({ url: 'http://shop.example/', secure: false, sourceScheme: 'Secure' });
  });
  it('leaves cookies that never reach the disk', async () => {
    const { send, saved } = devtools([cookie({ session: true, expires: -1 })]);
    await saveCookiesAgain(send);
    expect(saved).toEqual([]);
  });
  // DevTools leaves out bytes that are not UTF-8 but still counts them in `size`; saved again, the cookie would change.
  it('does not touch a cookie DevTools cannot show whole', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { send, saved } = devtools([cookie({ name: 'latin', value: 'SECRETd', size: 15 }), cookie({ name: 'utf8', value: 'żółć' })]);
    await saveCookiesAgain(send);
    expect(saved.map((c) => c['name'])).toEqual(['utf8']);
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain('SECRET');
    log.mockRestore();
  });
  it('goes on after a cookie that cannot be saved, and never logs a value', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { send, saved } = devtools([cookie({ name: 'refused' }), cookie({ name: 'broken' }), cookie()], (c) => {
      if (c.name === 'broken') throw new Error('invalid');
      return { success: c.name !== 'refused' };
    });
    await saveCookiesAgain(send);
    expect(saved.map((c) => c['name'])).toEqual(['refused', 'broken', 'sid']);
    expect(log).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(log.mock.calls)).not.toContain('SECRET');
    log.mockRestore();
  });
});

describe('with a profile on disk', () => {
  let profile: string;
  const fileOf = (dir: string): string => join(profile, 'Partitions', dir, 'Network', 'Cookies');
  /** A cookie database with one row per entry: 'plain' as 1.0.1 left it, 'encrypted' as now. */
  function database(dir: string, rows: ('plain' | 'encrypted')[]): void {
    mkdirSync(dirname(fileOf(dir)), { recursive: true });
    const db = new DatabaseSync(fileOf(dir));
    db.exec('CREATE TABLE cookies (value TEXT NOT NULL, encrypted_value BLOB NOT NULL)');
    for (const r of rows) db.prepare('INSERT INTO cookies VALUES (?, ?)').run(r === 'plain' ? 'v' : '', new Uint8Array(r === 'plain' ? 0 : 3));
    db.close();
  }
  beforeEach(() => {
    profile = mkdtempSync(join(tmpdir(), 'gsmradar-test-'));
  });
  afterEach(() => rmSync(profile, { recursive: true, force: true }));

  it('tells a database with an unencrypted cookie from one without', () => {
    database('store-a', ['encrypted', 'plain']);
    database('store-b', ['encrypted']);
    expect(hasPlainCookies(fileOf('store-a'))).toBe(true);
    expect(hasPlainCookies(fileOf('store-b'))).toBe(false);
    expect(hasPlainCookies(fileOf('store-none'))).toBe(false);
  });
  it('opens only the store sessions that hold unencrypted cookies, at every start until none do', async () => {
    database('store-u-elgar-pl', ['plain']);
    database('store-gsmok', ['encrypted']);
    database('other', ['plain']);
    const opened: string[] = [];
    const open = async (id: string): Promise<void> => void opened.push(id);
    await encryptSavedCookies(profile, open);
    await encryptSavedCookies(profile, open);
    expect(opened).toEqual(['u-elgar-pl', 'u-elgar-pl']);
  });
  it('has nothing to do in a new profile', async () => {
    const open = vi.fn();
    await encryptSavedCookies(profile, open);
    expect(open).not.toHaveBeenCalled();
  });
  it('does the other stores when one has an unreadable database or fails, and never throws', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const id of ['store-a', 'store-b', 'store-c']) database(id, ['plain']);
    writeFileSync(fileOf('store-a'), 'not a database, but long enough to be read as the header of one'.repeat(20));
    const opened: string[] = [];
    await encryptSavedCookies(profile, async (id) => {
      opened.push(id);
      if (id === 'b') throw new Error('no window');
    });
    expect(opened).toEqual(['b', 'c']);
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });
});
