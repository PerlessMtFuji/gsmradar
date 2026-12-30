import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { periodsAt } from '../../src/shared/periods';
import worker, { type Env, handle } from '../../licznik/src/index';
import { MAX_REPORTS } from '../../licznik/src/reports';

const MIGRATIONS = resolve(__dirname, '../../licznik/migrations');
const migration = readdirSync(MIGRATIONS).sort().map((file) => readFileSync(join(MIGRATIONS, file), 'utf8')).join('\n');
const NOW = new Date('2026-12-22T12:00:00Z');

let db: DatabaseSync;
let limit: ReturnType<typeof vi.fn<(o: { key: string }) => Promise<{ success: boolean }>>>;
let limitReports: typeof limit;
let env: Env;

/** D1 as far as the Worker uses it, on a real SQLite with the real migration; a batch is one transaction. */
beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(migration);
  limit = vi.fn(async (_o: { key: string }) => ({ success: true }));
  limitReports = vi.fn(async (_o: { key: string }) => ({ success: true }));
  const prepare = (sql: string) => ({ bind: (...values: SQLInputValue[]) => ({ run: () => ({ meta: { changes: Number(db.prepare(sql).run(...values).changes) } }) }) });
  const batch = async (statements: { run(): unknown }[]) => {
    db.exec('BEGIN');
    const results = statements.map((s) => s.run());
    db.exec('COMMIT');
    return results;
  };
  env = { DB: { prepare, batch }, LIMITER: { limit }, REPORT_LIMITER: { limit: limitReports } } as unknown as Env;
});

const rows = () => Object.fromEntries(db.prepare('SELECT period, count FROM counts').all().map((r) => [r['period'], r['count']]));
const post = (body: string, init: RequestInit = {}, path = '/') =>
  handle(new Request(`https://licznik.test${path}`, { method: 'POST', body, headers: { 'cf-connecting-ip': '203.0.113.7' }, ...init }), env, NOW);

describe('npm run licznik', () => {
  it('shows days, weeks and months also at the end of a year', () => {
    const { scripts } = JSON.parse(readFileSync(resolve(__dirname, '../../package.json'), 'utf8')) as { scripts: Record<string, string> };
    const query = /--command "([^"]+)"/.exec(scripts['licznik']!)![1]!;
    const add = db.prepare('INSERT OR IGNORE INTO counts (period, count) VALUES (?, 1)');
    for (let day = Date.UTC(2027, 0, 1); day <= Date.UTC(2027, 11, 15); day += 86_400_000) {
      for (const period of Object.values(periodsAt(new Date(day)))) add.run(period);
    }
    const shown = db.prepare(query).all().map((r) => String(r['period']));
    expect(shown).toEqual(expect.arrayContaining(['2027-12-15', '2027-12-01', '2027-W50', '2027-W40', '2027-12', '2027-01']));
  });
});

describe('the counter', () => {
  it("adds one to each reported period, dated by the server's clock in Poland", async () => {
    const response = await post('{"periods":["day","week","month"]}');
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(rows()).toEqual({ '2026-12-22': 1, '2026-W52': 1, '2026-12': 1 });
    await post('{"periods":["day","week","month"]}');
    expect(rows()).toEqual({ '2026-12-22': 2, '2026-W52': 2, '2026-12': 2 });
  });

  it('counts a period named twice once', async () => {
    expect((await post('{"periods":["day","day"]}')).status).toBe(204);
    expect(rows()).toEqual({ '2026-12-22': 1 });
  });

  it.each([
    ['an empty list', '{"periods":[]}'],
    ['an unknown period', '{"periods":["day","year"]}'],
    ['a name every object has', '{"periods":["toString"]}'],
    ['a period that is not text', '{"periods":[["day"]]}'],
    ['a list that is not one', '{"periods":"day"}'],
    ['an extra field', '{"periods":["day"],"id":"x"}'],
    ['broken JSON', '{"periods":["day"'],
    ['no object', 'null'],
    ['nothing', ''],
    ['more than 200 bytes', `{"periods":["day"]${' '.repeat(200)}}`],
    ['more than 200 bytes in fewer characters', `{"periods":["day"]}${'\u3000'.repeat(100)}`],
  ])('refuses %s and counts nothing', async (_n, body) => {
    expect((await post(body)).status).toBe(400);
    expect(rows()).toEqual({});
  });

  it('answers only POST on /', async () => {
    expect((await handle(new Request('https://licznik.test/'), env, NOW)).status).toBe(405);
    expect((await post('{"periods":["day"]}', { method: 'PUT' })).status).toBe(405);
    expect((await post('{"periods":["day"]}', {}, '/wyniki')).status).toBe(404);
    expect(rows()).toEqual({});
  });

  it('limits requests per address and counts nothing over the limit', async () => {
    limit.mockResolvedValueOnce({ success: false });
    expect((await post('{"periods":["day"]}')).status).toBe(429);
    expect(limit).toHaveBeenCalledWith({ key: '203.0.113.7' });
    expect(rows()).toEqual({});
  });

  it('is what the Worker runs, on the present time', async () => {
    const response = await worker.fetch(new Request('https://licznik.test/', { method: 'POST', body: '{"periods":["day"]}' }), env);
    expect(response.status).toBe(204);
    expect(Object.values(rows())).toEqual([1]);
  });
});

describe('reports of mistakes', () => {
  const good = { version: '1.0.3', text: 'Nie działa gsmok', contact: 'jan@example.test', diagnostics: 'H4sIAAAA' };
  const json = { 'cf-connecting-ip': '203.0.113.7', 'content-type': 'application/json' };
  const send = (body: unknown, headers: Record<string, string> = json) => post(typeof body === 'string' ? body : JSON.stringify(body), { headers }, '/zgloszenie');
  const reports = () => db.prepare('SELECT day, version, text, contact, diagnostics FROM reports').all().map((r) => ({ ...r }));

  it('keeps what the user wrote and the day, and touches no counter', async () => {
    expect((await send(good)).status).toBe(204);
    expect((await send({ ...good, contact: '', diagnostics: '' })).status).toBe(204);
    expect(reports()).toEqual([
      { day: '2026-12-22', ...good },
      { day: '2026-12-22', ...good, contact: '', diagnostics: null },
    ]);
    expect(rows()).toEqual({});
  });

  it.each([
    ['no text', { ...good, text: ' \n' }],
    ['too much text', { ...good, text: 'x'.repeat(4001) }],
    ['too long a contact', { ...good, contact: 'x'.repeat(201) }],
    ['a version that is not one', { ...good, version: '<b>' }],
    ['a file that is not packed', { ...good, diagnostics: '<html>' }],
    ['too big a file', { ...good, diagnostics: 'A'.repeat(250_001) }],
    ['a missing field', { ...good, contact: undefined }],
    ['an extra field', { ...good, id: 'x' }],
    ['broken JSON', '{"text":'],
    ['a list', '[]'],
    ['too many bytes', `${JSON.stringify(good)}${' '.repeat(300_000)}`],
  ])('refuses %s', async (_n, body) => {
    expect((await send(body)).status).toBe(400);
    expect(reports()).toEqual([]);
  });

  it('answers only the program: POST, in a type no foreign page can send', async () => {
    expect((await handle(new Request('https://licznik.test/zgloszenie'), env, NOW)).status).toBe(405);
    expect((await handle(new Request('https://licznik.test/zgloszenie', { method: 'OPTIONS' }), env, NOW)).status).toBe(405);
    expect((await send(good, { 'content-type': 'text/plain' })).status).toBe(415);
    expect(reports()).toEqual([]);
  });

  it('has a limit per address of its own', async () => {
    limitReports.mockResolvedValueOnce({ success: false });
    expect((await send(good)).status).toBe(429);
    expect(limitReports).toHaveBeenCalledWith({ key: '203.0.113.7' });
    expect(limit).not.toHaveBeenCalled();
    expect(reports()).toEqual([]);
  });

  it('takes no more once there are too many', async () => {
    const add = db.prepare("INSERT INTO reports (day, version, text, contact) VALUES ('2026-12-22', '1.0.3', 'x', '')");
    for (let i = 0; i < MAX_REPORTS; i++) add.run();
    expect((await send(good)).status).toBe(503);
    db.exec('DELETE FROM reports WHERE id = 1');
    expect((await send(good)).status).toBe(204);
  });
});
