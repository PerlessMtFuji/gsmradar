/** What the user says about a mistake in the program; `diagnostics` is the name of a saved report of a page, to go with it. */
export interface BugReport {
  text: string;
  /** Where to answer; may be empty. */
  contact: string;
  diagnostics: string | null;
}

/** `busy`: the server takes no more for now; `no-file`: the saved report could not be read, so nothing was sent. */
export type ReportOutcome = 'sent' | 'busy' | 'failed' | 'no-file';

/** The newest saved report of a store's page. */
export interface SavedReport {
  file: string;
  storeId: string;
  /** `YYYY-MM-DD HH:mm`, local time. */
  time: string;
}

export const MAX_REPORT_TEXT = 4000;
export const MAX_REPORT_CONTACT = 200;
/** Of the packed report, in base64. The biggest descriptions of pages take a fraction of it. */
export const MAX_REPORT_FILE = 250_000;
/** Where on the counter's server the reports go. */
export const REPORT_PATH = '/zgloszenie';
