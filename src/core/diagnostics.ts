const pad = (n: number): string => String(n).padStart(2, '0');

/** Where a saved store page goes: `<dir>\<storeId>-YYYYMMDD-HHmmss.html`, in local time. */
export function diagnosticsPath(dir: string, storeId: string, now: Date): string {
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${dir.replace(/[\\/]+$/, '')}\\${storeId}-${date}-${time}.html`;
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
