// Sends what the user wrote about a mistake to the author's server (licznik/), and only when they press the button.
import { app } from 'electron';
import { gzipSync } from 'node:zlib';
import { type BugReport, MAX_REPORT_CONTACT, MAX_REPORT_FILE, MAX_REPORT_TEXT, REPORT_PATH, type ReportOutcome } from '../shared/report';
import { readReport } from './diagnostics';
import { USAGE_URL } from './usage';

const SEND_TIMEOUT_MS = 20_000;

/** A report as the window may send it; null for anything else. */
function cleanReport(raw: unknown): BugReport | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { text, contact, diagnostics } = raw as Record<string, unknown>;
  if (typeof text !== 'string' || text.trim() === '' || text.length > MAX_REPORT_TEXT) return null;
  if (typeof contact !== 'string' || contact.length > MAX_REPORT_CONTACT) return null;
  if (diagnostics !== null && typeof diagnostics !== 'string') return null;
  return { text: text.trim(), contact: contact.trim(), diagnostics };
}

/** The saved report packed for sending; null when it is gone, or too big. */
function packed(file: string): string | null {
  const report = readReport(file);
  if (report === null) return null;
  const text = gzipSync(report).toString('base64');
  return text.length <= MAX_REPORT_FILE ? text : null;
}

/** Sends the report with the version of the program and nothing more about the user. Never throws. */
export async function sendReport(raw: unknown, server: string = USAGE_URL): Promise<ReportOutcome> {
  const report = cleanReport(raw);
  if (!report) return 'failed';
  const diagnostics = report.diagnostics === null ? '' : packed(report.diagnostics);
  if (diagnostics === null) return 'no-file';
  try {
    // Node's fetch, like the counter's: Chromium's would add the user's language and system.
    const { status } = await fetch(new URL(REPORT_PATH, server), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'gsmradar' },
      body: JSON.stringify({ version: app.getVersion(), text: report.text, contact: report.contact, diagnostics }),
      redirect: 'manual',
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (status === 204) return 'sent';
    return status === 429 || status === 503 ? 'busy' : 'failed';
  } catch {
    return 'failed';
  }
}
