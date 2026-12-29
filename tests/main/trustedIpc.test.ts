import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (event: unknown, ...args: unknown[]) => unknown;
const handlers = vi.hoisted(() => new Map<string, unknown>());
vi.mock('electron', () => ({
  app: { isPackaged: true },
  protocol: {},
  session: {},
  ipcMain: { handle: (channel: string, handler: unknown) => void handlers.set(channel, handler) },
}));

const { isTrusted, trustedHandle } = await import('../../src/main/trustedIpc');

const ADDRESS = 'app://gsmradar/index.html';
const page = (url = ADDRESS) => {
  const mainFrame = { url };
  return { mainFrame };
};

describe('isTrusted', () => {
  it('takes the main frame of the window on its own page, also at a fragment', () => {
    for (const url of [ADDRESS, `${ADDRESS}#x`]) {
      const wc = page(url);
      expect(isTrusted({ sender: wc, senderFrame: wc.mainFrame }, wc, ADDRESS)).toBe(true);
    }
  });

  it('refuses another sender, a frame inside the page and a frame that is gone', () => {
    const wc = page();
    const other = page();
    expect(isTrusted({ sender: other, senderFrame: other.mainFrame }, wc, ADDRESS)).toBe(false);
    expect(isTrusted({ sender: other, senderFrame: wc.mainFrame }, wc, ADDRESS)).toBe(false);
    expect(isTrusted({ sender: wc, senderFrame: { url: ADDRESS } }, wc, ADDRESS)).toBe(false);
    expect(isTrusted({ sender: wc, senderFrame: null }, wc, ADDRESS)).toBe(false);
    const gone = {
      get url(): string {
        throw new Error('Render frame was disposed');
      },
    };
    expect(isTrusted({ sender: wc, senderFrame: gone }, { mainFrame: gone }, ADDRESS)).toBe(false);
    const closed = { mainFrame: gone };
    expect(isTrusted({ sender: closed, senderFrame: gone }, closed, ADDRESS)).toBe(false);
  });

  it.each(['app://gsmradar/teach.html', `${ADDRESS}?x`, 'app://evil/index.html', 'https://gsmradar/index.html', 'about:blank', ''])('refuses the document %s', (url) => {
    const wc = page(url);
    expect(isTrusted({ sender: wc, senderFrame: wc.mainFrame }, wc, ADDRESS)).toBe(false);
  });
});

describe('trustedHandle', () => {
  const wc = page();
  const answer = vi.fn((...args: unknown[]) => args.length);
  beforeEach(() => {
    answer.mockClear();
    trustedHandle(wc as never, ADDRESS, 'kanal', answer);
  });

  it('gives the arguments to the handler, without the event', () => {
    expect((handlers.get('kanal') as Handler)({ sender: wc, senderFrame: wc.mainFrame }, 'a', 2)).toBe(2);
    expect(answer.mock.calls).toEqual([['a', 2]]);
  });

  it('refuses with an error that tells nothing', () => {
    const refused = (): unknown => (handlers.get('kanal') as Handler)({ sender: page(), senderFrame: null }, 'tajne');
    expect(refused).toThrow(/^odmowa$/);
    expect(answer).not.toHaveBeenCalled();
  });
});

it('is the only place that answers a page', () => {
  const src = join(__dirname, '../../src');
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
  expect(files.length).toBeGreaterThan(50);
  // Any way to answer or hear a page: `handle`, `handleOnce`, `on`, and the same on a window's own `ipc`.
  const answers = /\bipcMain\s*(?:\.\s*(?:handle|handleOnce|on|once|addListener)\b|\[)|\.ipc\s*\./;
  expect(files.filter((f) => answers.test(readFileSync(join(src, f), 'utf8')))).toEqual([join('main', 'trustedIpc.ts')]);
});
