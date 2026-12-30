import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cookieState, encryptSavedCookies, type MigrationMemory, saveCookiesAgain, type Send, type StuckStores } from '../../src/main/encryptCookies';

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
    expect(log.mock.calls).toEqual([['nie zapisano ponownie ciasteczek: 1']]);
    log.mockRestore();
  });
  it('goes on after a cookie that cannot be saved, and logs neither names nor values', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { send, saved } = devtools([cookie({ name: 'refused' }), cookie({ name: 'broken' }), cookie()], (c) => {
      if (c.name === 'broken') throw new Error('invalid: broken=SECRET');
      return { success: c.name !== 'refused' };
    });
    await saveCookiesAgain(send);
    expect(saved.map((c) => c['name'])).toEqual(['refused', 'broken', 'sid']);
    expect(log.mock.calls).toEqual([['nie zapisano ponownie ciasteczek: 2']]);
    log.mockRestore();
  });
});

describe('with a profile on disk', () => {
  const OLD = 'STARA-WARTOSC-';
  let profile: string;
  let log: ReturnType<typeof vi.spyOn>;
  const folderOf = (id: string): string => join(profile, 'Partitions', `store-${id}`, 'Network');
  const fileOf = (id: string): string => join(folderOf(id), 'Cookies');
  function change(id: string, work: (db: DatabaseSync) => void): void {
    const db = new DatabaseSync(fileOf(id));
    try {
      work(db);
    } finally {
      db.close();
    }
  }
  /** A cookie database with one row per entry: 'plain' as 1.0.1 left it, 'encrypted' as now. */
  function database(id: string, rows: ('plain' | 'encrypted')[]): void {
    mkdirSync(folderOf(id), { recursive: true });
    change(id, (db) => {
      db.exec('CREATE TABLE cookies (value TEXT NOT NULL, encrypted_value BLOB NOT NULL)');
      for (const r of rows) db.prepare('INSERT INTO cookies VALUES (?, ?)').run(r === 'plain' ? OLD.repeat(20) : '', new Uint8Array(r === 'plain' ? 0 : 3));
    });
  }
  /** As a finished migration leaves it: encrypted, with the old values still in the free part of the file. */
  const encrypt = (id: string): void => change(id, (db) => db.exec("UPDATE cookies SET value = '', encrypted_value = x'010203'"));
  function leftBy101(id: string): void {
    database(id, Array.from({ length: 50 }, () => 'plain'));
    encrypt(id);
    expect(leftovers(id)).toEqual(['Cookies']);
  }
  /** The files beside the database, itself included, that still have the old value. */
  const leftovers = (id: string): string[] => readdirSync(folderOf(id)).filter((name) => readFileSync(join(folderOf(id), name)).includes(OLD));
  const breakFile = (id: string): void => writeFileSync(fileOf(id), 'not a database, but long enough to be read as the header of one'.repeat(20));

  /** cookie-migration.json: `file.now` is what it holds. */
  function memoryOf(now?: MigrationMemory) {
    const file = { now };
    return { file, read: () => file.now, save: (next: MigrationMemory) => void (file.now = next) };
  }
  const NOTHING: MigrationMemory = { tried: [], kept: [] };
  /** An `open` that only writes down which stores it got. */
  function opening() {
    const opened: string[] = [];
    return { opened, open: async (id: string): Promise<void> => void opened.push(id) };
  }

  beforeEach(() => {
    profile = mkdtempSync(join(tmpdir(), 'gsmradar-test-'));
    log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    log.mockRestore();
    rmSync(profile, { recursive: true, force: true });
  });

  describe('cookieState', () => {
    it('tells unencrypted, encrypted, missing and unreadable apart', () => {
      database('a', ['encrypted', 'plain']);
      database('b', ['encrypted']);
      database('c', ['plain']);
      breakFile('c');
      mkdirSync(folderOf('d'), { recursive: true });
      writeFileSync(fileOf('d'), '');
      expect(['a', 'b', 'c', 'd', 'none'].map((id) => cookieState(fileOf(id)))).toEqual(['plain', 'clean', 'unreadable', 'unreadable', 'none']);
    });
    it('does not take a locked database for one with nothing to do', () => {
      database('a', ['plain']);
      const other = new DatabaseSync(fileOf('a'));
      other.exec('BEGIN EXCLUSIVE');
      expect(cookieState(fileOf('a'))).toBe('unreadable');
      other.close();
      expect(cookieState(fileOf('a'))).toBe('plain');
    });
    // Killed while it writes, Chromium leaves a journal from which the database must be put back first.
    it('reads a database whose last writing was cut off', () => {
      database('a', Array.from({ length: 200 }, () => 'encrypted'));
      database('cut', ['encrypted']);
      const db = new DatabaseSync(fileOf('a'));
      db.exec("PRAGMA cache_size = 1; BEGIN; UPDATE cookies SET value = 'x', encrypted_value = zeroblob(900)");
      copyFileSync(fileOf('a'), fileOf('cut'));
      copyFileSync(`${fileOf('a')}-journal`, `${fileOf('cut')}-journal`);
      db.close();
      expect(cookieState(fileOf('cut'))).toBe('clean');
    });
  });

  it('has nothing to do in a new profile', async () => {
    const { opened, open } = opening();
    const memory = memoryOf();
    expect(await encryptSavedCookies(profile, open, memory)).toEqual({ stuck: [] });
    expect([opened, memory.file.now, log.mock.calls]).toEqual([[], NOTHING, []]);
  });

  it('tries every store session with unencrypted cookies once, written down before it is opened', async () => {
    database('u-elgar-pl', ['plain']);
    database('gsmok', ['encrypted']);
    database('u-zepsuta-pl', ['plain']);
    breakFile('u-zepsuta-pl');
    mkdirSync(join(profile, 'Partitions', 'other', 'Network'), { recursive: true });
    copyFileSync(fileOf('u-elgar-pl'), join(profile, 'Partitions', 'other', 'Network', 'Cookies'));
    const memory = memoryOf();
    const seen: unknown[] = [];
    const open = async (id: string): Promise<void> => void seen.push([id, memory.file.now?.tried]);
    const ids = ['u-elgar-pl', 'u-zepsuta-pl'];
    expect(await encryptSavedCookies(profile, open, memory)).toEqual({ stuck: [] });
    expect(seen).toEqual(ids.map((id) => [id, ids]));

    // Still not encrypted at the next start: these are for the user to decide, not to be opened again.
    seen.length = 0;
    expect(await encryptSavedCookies(profile, open, memory)).toEqual({ stuck: ids });
    expect([seen, memory.file.now]).toEqual([[], { tried: ids, kept: [] }]);
  });

  it('forgets a store once it is encrypted, and leaves no old value on the disk', async () => {
    leftBy101('a');
    // The journals Chromium may have left beside it.
    writeFileSync(`${fileOf('a')}-journal`, Buffer.concat([Buffer.alloc(512), Buffer.from(OLD.repeat(5000))]));
    const { opened, open } = opening();
    const memory = memoryOf({ tried: ['a'], kept: [] });
    expect(await encryptSavedCookies(profile, open, memory)).toEqual({ stuck: [] });
    expect([opened, memory.file.now, leftovers('a')]).toEqual([[], NOTHING, []]);
    expect(cookieState(fileOf('a'))).toBe('clean');
  });

  it('empties a write-ahead log too', async () => {
    database('a', Array.from({ length: 50 }, () => 'plain'));
    const db = new DatabaseSync(fileOf('a'));
    db.exec("PRAGMA journal_mode = WAL; UPDATE cookies SET value = value || 'x'; UPDATE cookies SET value = '', encrypted_value = x'01'");
    // Copied while in use: as after a crash.
    mkdirSync(folderOf('b'), { recursive: true });
    for (const end of ['', '-wal']) copyFileSync(fileOf('a') + end, fileOf('b') + end);
    db.close();
    expect(leftovers('b')).toEqual(['Cookies', 'Cookies-wal']);
    await encryptSavedCookies(profile, opening().open, memoryOf({ tried: ['b'], kept: [] }));
    expect(leftovers('b')).toEqual([]);
  });

  /** A reader elsewhere: the state can be read, but nothing be written. Returns how to end it. */
  function readElsewhere(id: string): () => void {
    const other = new DatabaseSync(fileOf(id));
    other.exec('BEGIN');
    other.prepare('SELECT * FROM cookies').iterate().next();
    return () => other.close();
  }
  function lock(id: string): () => void {
    const other = new DatabaseSync(fileOf(id));
    other.exec('BEGIN EXCLUSIVE');
    return () => other.close();
  }

  // An encrypted store: that its old values are still to be removed must never make the program say it is not.
  it.each([['after 1.0.2', undefined], ['after a try', { tried: ['a'], kept: [] }]])('does not ask about an encrypted store that could not be written anew (%s)', async (_when, saved) => {
    leftBy101('a');
    const memory = memoryOf(saved);
    const { opened, open } = opening();
    const keep = vi.fn(async () => true);
    const due: MigrationMemory = { tried: [], kept: [], vacuum: ['a'] };
    const start = async (): Promise<unknown> => [await encryptSavedCookies(profile, open, memory, { keep }), memory.file.now];

    let release = readElsewhere('a');
    expect(await start()).toEqual([{ stuck: [] }, due]);
    release();
    release = lock('a');
    expect(await start()).toEqual([{ stuck: [] }, due]);
    expect(await start()).toEqual([{ stuck: [] }, due]);
    release();
    expect(leftovers('a')).toEqual(['Cookies']);
    expect(await start()).toEqual([{ stuck: [] }, NOTHING]);
    expect([leftovers('a'), opened, keep.mock.calls]).toEqual([[], [], []]);
  });

  it('migrates a store that has unencrypted cookies again, whatever was still to be done in it', async () => {
    database('a', ['plain']);
    const memory = memoryOf({ tried: [], kept: [], vacuum: ['a'] });
    const { opened, open } = opening();
    await encryptSavedCookies(profile, open, memory);
    expect([opened, memory.file.now]).toEqual([['a'], { tried: ['a'], kept: [] }]);
  });

  it('waits a moment for locked databases, for all of them together', async () => {
    const ids = Array.from({ length: 8 }, (_, i) => `s${i}`);
    for (const id of ids) database(id, ['encrypted']);
    const release = ids.map(lock);
    try {
      setTimeout(() => release[0]!(), 200);
      const { opened, open } = opening();
      const from = Date.now();
      await encryptSavedCookies(profile, open, memoryOf(NOTHING));
      // One after another they would take 6 s.
      expect(Date.now() - from).toBeLessThan(3000);
      expect(opened).toEqual(ids.slice(1));
    } finally {
      release.slice(1).forEach((end) => end());
    }
  });

  it('leaves folders that are no session of a store', async () => {
    for (const id of ['A', 'a%7Bb', 'a.b', '']) database(id, ['plain']);
    const { opened, open } = opening();
    await encryptSavedCookies(profile, open, memoryOf());
    expect(opened).toEqual([]);
  });

  // 1.0.2 encrypted the cookies without a memory of it, and Chromium does not always wipe what it replaces.
  it('cleans databases an earlier version encrypted, once', async () => {
    leftBy101('a');
    leftBy101('b');
    const memory = memoryOf();
    await encryptSavedCookies(profile, opening().open, memory);
    expect([memory.file.now, leftovers('a'), leftovers('b')]).toEqual([NOTHING, [], []]);
    const before = readFileSync(fileOf('a'));
    await encryptSavedCookies(profile, opening().open, memory);
    expect(readFileSync(fileOf('a')).equals(before)).toBe(true);
  });

  it('asks about the stuck stores before it opens any session, and keeps what the user keeps', async () => {
    for (const id of ['a', 'b', 'nowa']) database(id, ['plain']);
    breakFile('b');
    const memory = memoryOf({ tried: ['a', 'b'], kept: [] });
    const { opened, open } = opening();
    const asked: unknown[] = [];
    const keep = async (stuck: StuckStores): Promise<boolean> => {
      asked.push([stuck, [...opened]]);
      return true;
    };
    await encryptSavedCookies(profile, open, memory, { keep });
    expect(asked).toEqual([[{ plain: ['a'], unreadable: ['b'] }, []]]);
    expect([opened, memory.file.now]).toEqual([['nowa'], { tried: ['nowa'], kept: ['a', 'b'] }]);

    // Never asked about again; tried again quietly, as nothing is lost by it.
    expect(await encryptSavedCookies(profile, open, memory, { keep })).toEqual({ stuck: ['nowa'] });
    expect(opened).toEqual(['nowa', 'a', 'b']);
    expect(memory.file.now?.kept).toEqual(['a', 'b', 'nowa']);
  });

  it('tries a store again when the user wants to be asked later, and writes down no consent', async () => {
    for (const id of ['a', 'nowa']) database(id, ['plain']);
    const memory = memoryOf({ tried: ['a'], kept: [] });
    const { opened, open } = opening();
    const keep = vi.fn(async () => 'later' as const);
    expect(await encryptSavedCookies(profile, open, memory, { keep })).toEqual({ stuck: ['a'] });
    expect([opened.sort(), memory.file.now]).toEqual([['a', 'nowa'], { tried: ['a', 'nowa'], kept: [] }]);
    await encryptSavedCookies(profile, open, memory, { keep });
    expect(keep.mock.calls).toHaveLength(2);
  });

  it('forgets a kept store that got encrypted after all', async () => {
    leftBy101('a');
    const memory = memoryOf({ tried: [], kept: ['a'] });
    await encryptSavedCookies(profile, opening().open, memory);
    expect([memory.file.now, leftovers('a')]).toEqual([NOTHING, []]);
  });

  it('forgets stores the user gave up and those no longer on the disk', async () => {
    database('a', ['plain']);
    const memory = memoryOf({ tried: ['a', 'dawna'], kept: ['inna'] });
    await encryptSavedCookies(profile, opening().open, memory, { keep: async () => false });
    expect(memory.file.now).toEqual(NOTHING);
  });

  it('asks again at the next start when the question got no answer, and still does the other stores', async () => {
    for (const id of ['a', 'nowa']) database(id, ['plain']);
    const memory = memoryOf({ tried: ['a'], kept: [] });
    const { opened, open } = opening();
    await encryptSavedCookies(profile, open, memory, { keep: () => Promise.reject(new Error('brak okna')) });
    expect([opened, memory.file.now]).toEqual([['nowa'], { tried: ['a', 'nowa'], kept: [] }]);
  });

  it('leaves a session that waits to be cleared', async () => {
    for (const id of ['a', 'b']) database(id, ['plain']);
    leftBy101('c');
    const { opened, open } = opening();
    const memory = memoryOf({ tried: ['b', 'c'], kept: [] });
    expect(await encryptSavedCookies(profile, open, memory, { busy: () => true })).toEqual({ stuck: [] });
    expect([opened, memory.file.now, leftovers('c')]).toEqual([[], { tried: ['b', 'c'], kept: [] }, ['Cookies']]);
  });

  it('does the other stores when one fails, and never throws', async () => {
    for (const id of ['a', 'b']) database(id, ['plain']);
    const opened: string[] = [];
    const open = async (id: string): Promise<void> => {
      opened.push(id);
      if (id === 'a') throw new Error('no window');
    };
    const refuse = (): never => {
      throw new Error('dysk pełny');
    };
    await encryptSavedCookies(profile, open, { read: () => undefined, save: refuse });
    expect(opened).toEqual(['a', 'b']);
    expect(await encryptSavedCookies(profile, open, { read: refuse, save: refuse })).toEqual({ stuck: [] });
    expect(JSON.stringify(log.mock.calls)).not.toContain(OLD);
  });
});
