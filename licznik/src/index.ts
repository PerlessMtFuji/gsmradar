import { PERIOD_KINDS, type PeriodKind, periodsAt } from '../../src/shared/periods';

interface Statement {
  bind(...values: string[]): Statement;
}

/** The bindings from wrangler.jsonc, as far as this Worker uses them. */
export interface Env {
  DB: { prepare(sql: string): Statement; batch(statements: Statement[]): Promise<unknown> };
  LIMITER: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

const MAX_BYTES = 200;
const ADD_ONE = 'INSERT INTO counts (period, count) VALUES (?, 1) ON CONFLICT(period) DO UPDATE SET count = count + 1';

const answer = (status: number): Response => new Response(null, { status });

/** The reported periods, each once; null for anything but exactly `{"periods":[...]}`. */
async function readPeriods(request: Request): Promise<PeriodKind[] | null> {
  if (Number(request.headers.get('content-length')) > MAX_BYTES) return null;
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BYTES) return null;
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (typeof body !== 'object' || body === null || Object.keys(body).join() !== 'periods') return null;
  const { periods } = body as { periods: unknown };
  if (!Array.isArray(periods) || periods.length === 0 || !periods.every((p) => PERIOD_KINDS.includes(p))) return null;
  return [...new Set(periods as PeriodKind[])];
}

/** Adds one to each reported period, dated here and not by the program. Logs nothing and keeps nothing about the sender. */
export async function handle(request: Request, env: Env, now: Date): Promise<Response> {
  if (new URL(request.url).pathname !== '/') return answer(404);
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
