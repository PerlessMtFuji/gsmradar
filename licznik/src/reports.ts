import { periodsAt } from '../../src/shared/periods';
import { MAX_REPORT_CONTACT, MAX_REPORT_FILE, MAX_REPORT_TEXT } from '../../src/shared/report';
import type { Env } from './index';
import { answer, readObject } from './request';

const MAX_BYTES = 300_000;
/** Beyond that nothing is taken until the author has removed some: nobody can fill the database. */
export const MAX_REPORTS = 1000;
const ADD = `INSERT INTO reports (day, version, text, contact, diagnostics) SELECT ?, ?, ?, ?, NULLIF(?, '') WHERE (SELECT COUNT(*) FROM reports) < ${MAX_REPORTS}`;
const FIELDS = 'contact,diagnostics,text,version';

/** What is saved of a report, in the order of `ADD`; null for anything the program does not send. */
async function readReport(request: Request): Promise<string[] | null> {
  const body = await readObject(request, MAX_BYTES);
  if (!body || Object.keys(body).sort().join() !== FIELDS) return null;
  const { version, text, contact, diagnostics } = body;
  if (typeof version !== 'string' || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(version)) return null;
  if (typeof text !== 'string' || text.trim() === '' || text.length > MAX_REPORT_TEXT) return null;
  if (typeof contact !== 'string' || contact.length > MAX_REPORT_CONTACT) return null;
  if (typeof diagnostics !== 'string' || diagnostics.length > MAX_REPORT_FILE || !/^[A-Za-z\d+/]*={0,2}$/.test(diagnostics)) return null;
  return [version, text, contact, diagnostics];
}

/** Saves one report with the day it came. Logs nothing and keeps nothing about the sender but what they wrote. */
export async function handleReport(request: Request, env: Env, now: Date): Promise<Response> {
  if (request.method !== 'POST') return answer(405);
  // A page in a browser cannot send this type to another site without asking first, and the answer to that is 405.
  if (request.headers.get('content-type') !== 'application/json') return answer(415);
  // The address only keys the limiter's short-lived count; it is never written anywhere.
  const { success } = await env.REPORT_LIMITER.limit({ key: request.headers.get('cf-connecting-ip') ?? '' });
  if (!success) return answer(429);
  const report = await readReport(request);
  if (!report) return answer(400);
  const { meta } = await env.DB.prepare(ADD).bind(periodsAt(now).day, ...report).run();
  return answer(meta.changes === 1 ? 204 : 503);
}
