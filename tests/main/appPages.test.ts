import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (request: { url: string }) => Promise<Response>;
const fake = vi.hoisted(() => ({ handlers: new Map<string, unknown>(), registered: [] as unknown[][], app: { isPackaged: false } }));
vi.mock('electron', () => ({
  app: fake.app,
  protocol: { registerSchemesAsPrivileged: (schemes: unknown[]) => void fake.registered.push(schemes) },
  session: { defaultSession: { protocol: { handle: (scheme: string, handler: unknown) => void fake.handlers.set(scheme, handler) } } },
}));

const { pageAddress, registerSchemes, rendererFile, serveAppPages, showOwnPage } = await import('../../src/main/appPages');

const folder = mkdtempSync(join(tmpdir(), 'gsmradar-pages-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
const root = join(folder, 'renderer');
mkdirSync(join(root, 'assets'), { recursive: true });
for (const name of ['index.html', 'teach.html', 'assets/index-CR_vC-Ae.js', 'assets/styles.css', 'assets/Font-Variable-B.ttf', 'assets/dane.bin']) {
  writeFileSync(join(root, name), name);
}
writeFileSync(join(folder, 'main.js'), 'tajne');
mkdirSync(join(folder, 'renderer-obok'));
writeFileSync(join(folder, 'renderer-obok', 'x.js'), 'tajne');

beforeEach(() => {
  fake.app.isPackaged = false;
  vi.unstubAllEnvs();
});

describe('pageAddress', () => {
  it('never leaves the program once it is packaged', () => {
    expect(pageAddress('index', { packaged: true, devUrl: 'http://evil.example' })).toBe('app://gsmradar/index.html');
    expect(pageAddress('teach', { packaged: true, devUrl: 'http://evil.example' })).toBe('app://gsmradar/teach.html');
  });

  it('is the dev server only for a program run from the project with one', () => {
    const devUrl = 'http://localhost:5173';
    expect(pageAddress('index', { packaged: false, devUrl })).toBe('http://localhost:5173/');
    expect(pageAddress('teach', { packaged: false, devUrl })).toBe('http://localhost:5173/teach.html');
    expect(pageAddress('index', { packaged: false })).toBe('app://gsmradar/index.html');
    expect(pageAddress('teach', { packaged: false, devUrl: '' })).toBe('app://gsmradar/teach.html');
  });
});

describe('rendererFile', () => {
  it.each(['index.html', 'teach.html', 'assets/index-CR_vC-Ae.js', 'assets/styles.css', 'assets/Font-Variable-B.ttf'])('gives %s', (name) => {
    expect(rendererFile(root, `app://gsmradar/${name}`)).toBe(join(root, name));
  });

  it('does not mind a query or a fragment', () => {
    expect(rendererFile(root, 'app://gsmradar/index.html?a=1#x')).toBe(join(root, 'index.html'));
  });

  it.each([
    'app://gsmradar/../main.js',
    'app://gsmradar/assets/../../main.js',
    'app://gsmradar/%2e%2e/main.js',
    'app://gsmradar/%2e%2e%2fmain.js',
    'app://gsmradar/%252e%252e%252fmain.js',
    'app://gsmradar/..%5cmain.js',
    'app://gsmradar/..\\main.js',
    'app://gsmradar/assets%5cstyles.css',
    'app://gsmradar/assets%2fstyles.css',
    'app://gsmradar/../renderer-obok/x.js',
    'app://gsmradar//main.js',
    'app://gsmradar/C:/Windows/win.ini',
    'app://gsmradar/C%3a%5cWindows%5cwin.ini',
    'app://gsmradar//evil.example/share/x.js',
    'app://gsmradar/index.html::$DATA',
    'app://gsmradar/index.html%3a%3a$DATA',
    'app://gsmradar/index.html.',
    'app://gsmradar/index.html%20',
    'app://gsmradar/index.html%00.js',
    'app://gsmradar/%',
    'app://gsmradar/nul',
    'app://gsmradar/con.js',
    'app://gsmradar',
    'app://gsmradar/',
    'app://gsmradar/assets',
    'app://gsmradar/assets/',
    'app://gsmradar/index.html/',
    'app://gsmradar/brak.html',
    'app://evil/index.html',
    'app://gsmradar.evil/index.html',
    'app://gsmradar:80/index.html',
    'app://user@gsmradar/index.html',
    'app:index.html',
    'file:///index.html',
    'https://gsmradar/index.html',
    'nie adres',
    '',
  ])('gives nothing for %s', (url) => {
    expect(rendererFile(root, url)).toBeNull();
  });
});

describe('serveAppPages', () => {
  const ask = (url: string): Promise<Response> => (fake.handlers.get('app') as Handler)({ url });

  it('serves the pages with their types, and nothing else', async () => {
    serveAppPages(root);
    const types = { 'index.html': 'text/html; charset=utf-8', 'assets/index-CR_vC-Ae.js': 'text/javascript; charset=utf-8', 'assets/styles.css': 'text/css; charset=utf-8', 'assets/Font-Variable-B.ttf': 'font/ttf', 'assets/dane.bin': 'application/octet-stream' };
    for (const [name, type] of Object.entries(types)) {
      const res = await ask(`app://gsmradar/${name}`);
      expect([res.status, res.headers.get('content-type'), res.headers.get('x-content-type-options'), await res.text()]).toEqual([200, type, 'nosniff', name]);
    }
    for (const bad of ['app://gsmradar/', 'app://gsmradar/%2e%2e%2fmain.js', 'app://evil/index.html']) {
      const res = await ask(bad);
      expect([res.status, await res.text()]).toEqual([404, '']);
    }
  });
});

it('registers both schemes in the one call Electron allows', () => {
  registerSchemes();
  expect(fake.registered).toEqual([
    [
      { scheme: 'app', privileges: { standard: true, secure: true } },
      { scheme: 'thumb', privileges: { standard: true, secure: true } },
    ],
  ]);
});

describe('showOwnPage', () => {
  function shown(page: 'index' | 'teach'): { address: string; loaded: string[]; lets(event: string, url: string): boolean; opens(url: string): unknown } {
    const listeners = new Map<string, (e: unknown) => void>();
    const loaded: string[] = [];
    let open: (o: { url: string }) => unknown = () => undefined;
    const wc = {
      on: (event: string, cb: (e: unknown) => void) => void listeners.set(event, cb),
      setWindowOpenHandler: (cb: typeof open) => void (open = cb),
      loadURL: async (url: string) => void loaded.push(url),
    };
    const address = showOwnPage(wc as never, page);
    return {
      address,
      loaded,
      lets(event, url) {
        const preventDefault = vi.fn();
        listeners.get(event)!({ url, preventDefault });
        return preventDefault.mock.calls.length === 0;
      },
      opens: (url) => open({ url }),
    };
  }

  it('keeps the window on its page: nothing else opens there or in a new window', () => {
    const { address, loaded, lets, opens } = shown('index');
    expect([address, loaded]).toEqual(['app://gsmradar/index.html', ['app://gsmradar/index.html']]);
    for (const event of ['will-navigate', 'will-redirect']) {
      for (const url of ['https://evil.example/', 'app://gsmradar/teach.html', 'app://gsmradar/index.html?x', 'file:///C:/x', 'nie adres']) {
        expect([event, url, lets(event, url)]).toEqual([event, url, false]);
      }
    }
    expect(opens('https://evil.example/')).toEqual({ action: 'deny' });
    expect(opens(address)).toEqual({ action: 'deny' });
  });

  it('lets a page load itself again, as the dev server asks it to after a change', () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://localhost:5173');
    for (const page of ['index', 'teach'] as const) {
      const { address, lets } = shown(page);
      expect(address.startsWith('http://localhost:5173/')).toBe(true);
      expect(lets('will-navigate', address)).toBe(true);
      expect(lets('will-navigate', 'http://localhost:5174/')).toBe(false);
    }
  });

  it('ignores a dev server once the program is packaged', () => {
    vi.stubEnv('ELECTRON_RENDERER_URL', 'http://evil.example');
    fake.app.isPackaged = true;
    expect(shown('teach').loaded).toEqual(['app://gsmradar/teach.html']);
  });
});
