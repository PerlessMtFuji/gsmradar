// The program's own pages (the main window and the wizard panel): they come from the program's files through app://, and
// their windows show nothing else. Only a program run from the project may take them from the dev server instead.
import { app, protocol, session, type WebContents } from 'electron';
import { statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { THUMB_SCHEME } from '../core/thumbnails';

export type AppPage = 'index' | 'teach';

const APP_SCHEME = 'app';
const APP_ROOT = `${APP_SCHEME}://gsmradar/`;
/** The built pages, beside the main script; in the packaged program inside app.asar. */
export const RENDERER = join(__dirname, '../renderer');

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.ttf': 'font/ttf',
};

/** Must run before `app.whenReady()`. Electron allows one such call, so it names both schemes. */
export function registerSchemes(): void {
  const privileges = { standard: true, secure: true };
  protocol.registerSchemesAsPrivileged([APP_SCHEME, THUMB_SCHEME].map((scheme) => ({ scheme, privileges })));
}

/** Plain names between single slashes: no encoding, backslash, colon or trailing dot, so nothing Windows would read differently. */
const PLAIN_PATH = /^(?:\/[\w-]+(?:\.[\w-]+)*)+$/;

/** The file in `root` that an app:// address means; null when there is none. */
export function rendererFile(root: string, url: string): string | null {
  if (!URL.canParse(url)) return null;
  const { href, pathname } = new URL(url);
  if (!href.startsWith(APP_ROOT) || !PLAIN_PATH.test(pathname)) return null;
  const file = join(root, pathname);
  return statSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
}

/** Serves the pages to the windows of the program, which use the default session; the stores' sessions do not know app://. */
export function serveAppPages(root: string): void {
  session.defaultSession.protocol.handle(APP_SCHEME, async ({ url }) => {
    try {
      const file = rendererFile(root, url);
      if (file === null) return new Response(null, { status: 404 });
      const type = TYPES[extname(file)] ?? 'application/octet-stream';
      return new Response(await readFile(file), { headers: { 'content-type': type, 'x-content-type-options': 'nosniff' } });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}

export function pageAddress(page: AppPage, o: { packaged: boolean; devUrl?: string }): string {
  if (o.packaged || !o.devUrl) return `${APP_ROOT}${page}.html`;
  return new URL(page === 'index' ? '/' : `/${page}.html`, o.devUrl).href;
}

/** Where this program has its page. */
export const ownAddress = (page: AppPage): string => pageAddress(page, { packaged: app.isPackaged, devUrl: process.env['ELECTRON_RENDERER_URL'] });

/** Whether `url` is the document at `address`, at whatever fragment. */
export const isDocument = (url: string, address: string): boolean => url.split('#', 1)[0] === address;

/** Opens the page in `wc` and keeps it there: it may only load itself again (the dev server asks for that). Returns its address. */
export function showOwnPage(wc: WebContents, page: AppPage): string {
  const address = ownAddress(page);
  const stay = (e: { url: string; preventDefault(): void }): void => {
    if (!isDocument(e.url, address)) e.preventDefault();
  };
  wc.on('will-navigate', stay);
  wc.on('will-redirect', stay);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  void wc.loadURL(address);
  return address;
}
