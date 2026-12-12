import type { TimeoutReport } from './runner';

const pad = (n: number): string => String(n).padStart(2, '0');

/** Where a saved store page goes: `<dir>\<storeId>-YYYYMMDD-HHmmss.html`, in local time. */
export function diagnosticsPath(dir: string, storeId: string, now: Date): string {
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${dir.replace(/[\\/]+$/, '')}\\${storeId}-${date}-${time}.html`;
}

/** One line of the timeout log (`przekroczenia-czasu.log` in the diagnostics folder), in local time. */
export function timeoutLogLine(r: TimeoutReport, now: Date): string {
  const when =
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
    `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  const limit = `${Math.round(r.timeoutMs / 1000)} s`;
  const parts = [when, r.storeId, `„${r.sent}”`];
  if (r.stage === 'start') {
    parts.push(`strona nie otworzyła się w ${limit}`, `wysłano: ${r.requested}`);
  } else {
    parts.push(
      `strona otwarta, ale po ${limit} wciąż się ładowała, bez wyników i bez znaku „brak wyników”`,
      `wysłano: ${r.requested}`,
    );
    if (r.pageUrl === undefined) parts.push('strony nie dało się odczytać');
    else parts.push(`otwarta: ${r.pageUrl}`, `rozmiar: ${r.htmlLength ?? 0} znaków`);
  }
  return `${parts.map((p) => p.replace(/\s+/g, ' ')).join(' | ')}\n`;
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

/**
 * Where a clicked offer opens: the user's browser, the store's own window, or nowhere.
 * Offer addresses come from shop pages, so only a web page of the store itself is ever opened.
 */
export function offerDestination(homeUrl: string, url: string, inBrowser: boolean): 'browser' | 'window' | null {
  if (!isStoreUrl(homeUrl, url)) return null;
  return inBrowser ? 'browser' : 'window';
}
