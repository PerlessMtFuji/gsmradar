import type { SavedReport } from '../shared/report';
import type { TimeoutReport } from './runner';

export const TIMEOUT_LOG = 'przekroczenia-czasu.log';
export const MAX_REPORTS = 20;
const MAX_LOG_LINES = 500;
/** What the program itself saves: reports, and whole pages in versions up to 1.0.2. */
const REPORT = /^[a-z\d][a-z\d_-]*-(\d{8}-\d{6})\.(?:html|json)$/;

const pad = (n: number): string => String(n).padStart(2, '0');

/** `YYYY-MM-DD HH:mm:ss` in local time. */
export const localTime = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

/** Where the report of a store page goes: `<dir>\<storeId>-YYYYMMDD-HHmmss.json`, in local time. */
export function diagnosticsPath(dir: string, storeId: string, now: Date): string {
  const stamp = localTime(now).replace(/[-:]/g, '').replace(' ', '-');
  return `${dir.replace(/[\\/]+$/, '')}\\${storeId}-${stamp}.json`;
}

/** Whether a file in the diagnostics folder is one the program saved there from a page. */
export const isReport = (name: string): boolean => REPORT.test(name);

/** Whether it is a whole page saved by a version up to 1.0.2; newer ones save only descriptions. */
export const isOldPage = (name: string): boolean => isReport(name) && name.endsWith('.html');

/** The newest report among the files; whole pages of older versions do not count. */
export function newestReport(names: string[]): SavedReport | null {
  const [file] = spareReports(names.filter((name) => !isOldPage(name)), 0);
  if (file === undefined) return null;
  const time = REPORT.exec(file)![1]!.replace(/^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)\d\d$/, '$1-$2-$3 $4:$5');
  return { file, storeId: file.replace(/-\d{8}-\d{6}\.json$/, ''), time };
}

/** Which of the files are reports beyond the newest `keep`. */
export function spareReports(names: string[], keep: number): string[] {
  const stamp = (name: string): string => REPORT.exec(name)![1]!;
  return names
    .filter(isReport)
    .sort((a, b) => stamp(b).localeCompare(stamp(a)))
    .slice(keep);
}

/** One line of the timeout log, in local time. It says nothing about what was searched for or at what address. */
export function timeoutLogLine(r: TimeoutReport, now: Date): string {
  const limit = `${Math.round(r.timeoutMs / 1000)} s`;
  const parts = [localTime(now), r.storeId];
  if (r.stage === 'start') {
    parts.push(`strona nie otworzyła się w ${limit}`);
  } else {
    parts.push(`strona otwarta, ale po ${limit} wciąż się ładowała, bez wyników i bez znaku „brak wyników”`);
    if (r.onStore === undefined) parts.push('strony nie dało się odczytać');
    else parts.push(`w hurtowni: ${r.onStore ? 'tak' : 'nie'}`, `rozmiar: ${r.htmlLength ?? 0} znaków`);
  }
  return `${parts.join(' | ')}\n`;
}

/** What stays of the log: its last lines, without those of versions up to 1.0.2, which held the phrase and addresses. */
export function keptLog(log: string): string {
  const lines = log.split(/\r?\n/).filter((line) => line !== '' && !line.includes('wysłano:'));
  return lines.slice(-MAX_LOG_LINES).map((line) => `${line}\n`).join('');
}

const bareHost = (host: string): string => host.replace(/^www\./, '');

/** Whether `url` is a web page of the store whose home page is `homeUrl` (same site or a subdomain of it). */
export function isStoreUrl(homeUrl: string, url: string): boolean {
  try {
    const target = new URL(url);
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return false;
    const site = bareHost(new URL(homeUrl).hostname);
    const host = bareHost(target.hostname);
    return host === site || host.endsWith(`.${site}`);
  } catch {
    return false;
  }
}
