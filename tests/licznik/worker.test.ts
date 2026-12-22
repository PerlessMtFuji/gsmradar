import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import worker, { type Env, handle } from '../../licznik/src/index';

const migration = readFileSync(resolve(__dirname, '../../licznik/migrations/0001_counts.sql'), 'utf8');
const NOW = new Date('2026-12-22T12:00:00Z');

let db: DatabaseSync;
let limit: ReturnType<typeof vi.fn<(o: { key: string }) => Promise<{ success: boolean }>>>;
let env: Env;

/** D1 as far as the Worker uses it, on a real SQLite with the real migration; a batch is one transaction. */
beforeEach(() => {
  db = new DatabaseSync(':memory:');
  db.exec(migration);
  limit = vi.fn(async (_o: { key: string }) => ({ success: true }));
  const prepare = (sql: string) => ({ bind: (...values: SQLInputValue[]) => ({ run: () => db.prepare(sql).run(...values) }) });
  const batch = async (statements: { run(): unknown }[]) => {
    db.exec('BEGIN');
    const results = statements.map((s) => s.run());
    db.exec('COMMIT');
    return results;
  };
  env = { DB: { prepare, batch }, LIMITER: { limit } } as unknown as Env;
});

const rows = () => Object.fromEntries(db.prepare('SELECT period, count FROM counts').all().map((r) => [r['period'], r['count']]));
const post = (body: string, init: RequestInit = {}, path = '/') =>
  handle(new Request(`https://licznik.test${path}`, { method: 'POST', body, headers: { 'cf-connecting-ip': '203.0.113.7' }, ...init }), env, NOW);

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
