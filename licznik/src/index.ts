import { PERIOD_KINDS, type PeriodKind, periodsAt } from '../../src/shared/periods';
import { REPORT_PATH } from '../../src/shared/report';
import { handleReport } from './reports';
import { answer, readObject } from './request';

interface Statement {
  bind(...values: string[]): Statement;
  run(): Promise<{ meta: { changes: number } }>;
}

interface Limiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** The bindings from wrangler.jsonc, as far as this Worker uses them. */
export interface Env {
  DB: { prepare(sql: string): Statement; batch(statements: Statement[]): Promise<unknown> };
  LIMITER: Limiter;
  REPORT_LIMITER: Limiter;
}

const MAX_BYTES = 200;
const ADD_ONE = 'INSERT INTO counts (period, count) VALUES (?, 1) ON CONFLICT(period) DO UPDATE SET count = count + 1';

/** The reported periods, each once; null for anything but exactly `{"periods":[...]}`. */
async function readPeriods(request: Request): Promise<PeriodKind[] | null> {
  const body = await readObject(request, MAX_BYTES);
  if (!body || Object.keys(body).join() !== 'periods') return null;
  const { periods } = body as { periods: unknown };
  if (!Array.isArray(periods) || periods.length === 0 || !periods.every((p) => PERIOD_KINDS.includes(p))) return null;
  return [...new Set(periods as PeriodKind[])];
}

/**
 * The counter, and next to it the reports of mistakes (reports.ts). Adds one to each reported period, dated here and not by
 * the program. Logs nothing and keeps nothing about the sender.
 */
export async function handle(request: Request, env: Env, now: Date): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname === REPORT_PATH) return handleReport(request, env, now);
  if (pathname !== '/') return answer(404);
  if (request.method !== 'POST') return answer(405);
  // The address only keys the limiter's short-lived count; it is never written anywhere.
  const { success } = await env.LIMITER.limit({ key: request.headers.get('cf-connecting-ip') ?? '' });
  if (!success) return answer(429);
  const kinds = await readPeriods(request);
  if (!kinds) return answer(400);
  const current = periodsAt(now);
  await env.DB.batch(kinds.map((kind) => env.DB.prepare(ADD_ONE).bind(current[kind])));
  return answer(204);
}

export default { fetch: (request: Request, env: Env): Promise<Response> => handle(request, env, new Date()) };
