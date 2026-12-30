import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createThumbRegistry, THUMB_MAX_BYTES, THUMB_MAX_REDIRECTS, THUMB_TIMEOUT_MS } from '../../src/core/thumbnails';

type Handler = (request: { url: string }) => Promise<Response>;
/** What a store answers: a redirect, or a picture that ends unless it is `open`. */
interface Answer { to?: string; status?: number; headers?: Record<string, string>; chunks?: number[]; open?: boolean; error?: boolean }
interface Options { url: string; session: { name: string }; redirect: string; useSessionCookies?: boolean }

const PNG = { 'content-type': 'image/png' };
const { requests, handlers, answers } = vi.hoisted(() => ({ requests: [] as unknown[], handlers: [] as unknown[], answers: new Map<string, unknown>() }));

/** net.request as Electron 45 does it: an address the store sends to is asked only after `followRedirect`. */
class FakeRequest extends EventEmitter {
  readonly headers: Record<string, string> = {};
  /** The addresses this request has asked. */
  readonly asked: string[] = [];
  /** Bytes the store has sent. */
  sent = 0;
  aborted = false;
  private followed = false;
  private readonly response = new EventEmitter();
  constructor(readonly options: Options) {
    super();
    requests.push(this);
  }
  setHeader(name: string, value: string): void {
    this.headers[name] = value;
  }
  end(): void {
    void this.ask(this.options.url);
  }
  followRedirect(): void {
    this.followed = true;
  }
  abort(): void {
    this.aborted = true;
  }
  private async ask(url: string): Promise<void> {
    this.asked.push(url);
    await Promise.resolve();
    if (this.aborted) return;
    const answer = (answers.get(url) ?? { status: 404 }) as Answer;
    if (answer.error) return void this.emit('error', new Error('net::ERR_FAILED'));
    if (answer.to) {
      this.followed = false;
      this.emit('redirect', 302, 'GET', answer.to, {});
      if (this.aborted) return;
      return this.followed ? this.ask(answer.to) : void this.emit('error', new Error('Redirect was cancelled'));
    }
    this.emit('response', Object.assign(this.response, { statusCode: answer.status ?? 200, headers: answer.headers ?? PNG }));
    for (const size of answer.chunks ?? [5]) {
      await Promise.resolve();
      if (this.aborted) return;
      this.sent += size;
      this.response.emit('data', Buffer.alloc(size, 'x'));
    }
    if (!answer.open && !this.aborted) this.response.emit('end');
  }
  /** The rest of an `open` picture comes. */
  complete(): void {
    this.response.emit('end');
  }
  /** The connection breaks in the middle of the picture. */
  breakOff(): void {
    this.response.emit('error', new Error('net::ERR_CONNECTION_RESET'));
  }
}

vi.mock('electron', () => ({
  protocol: {},
  BrowserWindow: class {},
  WebContentsView: class {},
  net: {
    request: (options: Options) => {
      if (options.url.endsWith('zakazany.png')) throw new Error('Invalid URL');
      return new FakeRequest(options);
    },
  },
  session: {
    defaultSession: { protocol: { handle: (_scheme: string, handler: unknown) => void handlers.push(handler) } },
    fromPartition: (name: string) => ({ name, getUserAgent: () => '', setUserAgent() {}, setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, on() {} }),
  },
}));

const { serveThumbnails, stopThumbnails } = await import('../../src/main/thumbnails');

const made = requests as FakeRequest[];
const asked = (): string[] => made.flatMap((r) => r.asked.map((url) => `${r.options.session.name} ${url}`));
const busy = new Set<string>();
let thumbs = createThumbRegistry();
const store = (url: string, answer: Answer = {}): void => void answers.set(url, answer);
const thumbOf = (url: string, id = 'a'): string => thumbs.register(id, `https://${id}.test/pl`, url)!;
const ask = (thumb: string): Promise<Response> => (handlers.at(-1) as Handler)({ url: thumb });
const statusOf = async (thumb: string): Promise<number> => (await ask(thumb)).status;

beforeEach(() => {
  requests.length = 0;
  answers.clear();
  busy.clear();
  thumbs = createThumbRegistry();
  serveThumbnails(thumbs, (id) => `https://${id}.test/pl`, (id) => busy.has(id));
});
afterEach(() => void vi.useRealTimers());

it('gives no picture of a store whose session waits to be cleared, not even one it already has', async () => {
  const [one, two, other] = [thumbOf('https://a.test/1.png'), thumbOf('https://a.test/2.png'), thumbOf('https://b.test/1.png', 'b')];
  for (const url of ['https://a.test/1.png', 'https://a.test/2.png', 'https://b.test/1.png']) store(url);
  expect(await statusOf(one)).toBe(200);
  busy.add('a');
  expect([await statusOf(one), await statusOf(two), await statusOf(other)]).toEqual([404, 404, 200]);
  expect(asked()).toEqual(['persist:store-a https://a.test/1.png', 'persist:store-b https://b.test/1.png']);
  // Once the session is clean, a picture not asked of the store before may be.
  busy.clear();
  expect(await statusOf(two)).toBe(200);
});

it('ends a request under way when the session is about to be cleared, and keeps nothing of it', async () => {
  store('https://a.test/1.png', { open: true });
  store('https://b.test/1.png', { open: true });
  const [one, other] = [thumbOf('https://a.test/1.png'), thumbOf('https://b.test/1.png', 'b')];
  const answer = statusOf(one);
  void ask(other);
  await vi.waitFor(() => expect(made.map((r) => r.sent)).toEqual([5, 5]));
  busy.add('a');
  stopThumbnails('a');
  expect(await answer).toBe(404);
  expect(made.map((r) => r.aborted)).toEqual([true, false]);
  // The store did not fail: with a clean session it is asked again.
  busy.clear();
  store('https://a.test/1.png');
  expect(await statusOf(one)).toBe(200);
  expect(made).toHaveLength(3);
});

it('asks through the session of the store, with its cookies and only its origin as the referer', async () => {
  store('https://a.test/1.png', { chunks: [2, 3] });
  const res = await ask(thumbOf('http://a.test/1.png'));
  expect([res.status, res.headers.get('content-type'), await res.text()]).toEqual([200, 'image/png', 'xxxxx']);
  expect(made[0]!.options).toMatchObject({ url: 'https://a.test/1.png', session: { name: 'persist:store-a' }, redirect: 'manual', useSessionCookies: true });
  expect(made[0]!.headers).toEqual({ Referer: 'https://a.test/' });
});

it('asks once for many rows, and never again after a failure', async () => {
  store('https://a.test/1.png');
  store('https://a.test/2.png', { error: true });
  const [one, two] = [thumbOf('https://a.test/1.png'), thumbOf('https://a.test/2.png')];
  expect(await Promise.all([one, one, two, two].map(statusOf))).toEqual([200, 200, 404, 404]);
  expect([await statusOf(one), await statusOf(two)]).toEqual([200, 404]);
  expect(made).toHaveLength(2);
});

it.each<[string, Answer]>([
  ['a page', { headers: { 'content-type': 'text/html' } }],
  ['no type', { headers: {} }],
  ['an error with a picture', { status: 404 }],
])('takes no %s for a picture and ends the request', async (_what, answer) => {
  store('https://a.test/1.png', { ...answer, open: true });
  expect(await statusOf(thumbOf('https://a.test/1.png'))).toBe(404);
  expect(made[0]!.aborted).toBe(true);
});

it('gives no picture that broke off', async () => {
  store('https://a.test/1.png', { open: true });
  const answer = statusOf(thumbOf('https://a.test/1.png'));
  await vi.waitFor(() => expect(made[0]!.sent).toBe(5));
  made[0]!.breakOff();
  expect(await answer).toBe(404);
});

describe('a redirect', () => {
  it.each(['https://obcy.test/1.png', 'https://a.test.obcy.test/1.png', 'http://a.test:8080/1.png', 'data:image/png;base64,AAAA'])('to %s ends the request before anything is asked there', async (to) => {
    store('https://a.test/1.png', { to });
    store(to);
    expect(await statusOf(thumbOf('https://a.test/1.png'))).toBe(404);
    expect(asked()).toEqual(['persist:store-a https://a.test/1.png']);
    expect(made[0]!.aborted).toBe(true);
  });

  it('inside the store is followed, over https also when it says http', async () => {
    store('https://a.test/1.png', { to: 'https://img.a.test/2.png' });
    store('https://img.a.test/2.png', { to: 'http://a.test/3.png' });
    store('https://a.test/3.png');
    expect(await statusOf(thumbOf('https://a.test/1.png'))).toBe(200);
    expect(asked().map((a) => a.split(' ')[1])).toEqual(['https://a.test/1.png', 'https://img.a.test/2.png', 'https://a.test/3.png']);
    expect(made.map((r) => [r.options.session.name, r.options.redirect, r.options.useSessionCookies, r.headers])).toEqual(
      made.map(() => ['persist:store-a', 'manual', true, { Referer: 'https://a.test/' }]),
    );
  });

  it('to an address Electron will not ask ends as no picture', async () => {
    store('https://a.test/1.png', { to: 'http://a.test/zakazany.png' });
    expect(await statusOf(thumbOf('https://a.test/1.png'))).toBe(404);
    expect(made[0]!.aborted).toBe(true);
    expect(await statusOf(thumbOf('https://a.test/zakazany.png'))).toBe(404);
  });

  it('hears nothing more of the request it replaced', async () => {
    store('https://a.test/1.png', { to: 'http://a.test/2.png' });
    store('https://a.test/2.png', { open: true, chunks: [5] });
    const answer = statusOf(thumbOf('https://a.test/1.png'));
    await vi.waitFor(() => expect(made[1]?.sent).toBe(5));
    made[0]!.emit('error', new Error('Redirect was cancelled'));
    expect(made[1]!.aborted).toBe(false);
    made[1]!.complete();
    expect(await answer).toBe(200);
  });

  it.each(['https', 'http'])('is followed three times, not four (%s)', async (scheme) => {
    expect(THUMB_MAX_REDIRECTS).toBe(3);
    for (let n = 0; n < 9; n++) store(`https://a.test/${n}.png`, { to: `${scheme}://a.test/${n + 1}.png` });
    expect(await statusOf(thumbOf('https://a.test/0.png'))).toBe(404);
    expect(asked()).toHaveLength(4);
    store('https://a.test/4.png');
    expect(await statusOf(thumbOf('https://a.test/1.png'))).toBe(200);
  });
});

describe('a picture over the limit', () => {
  const MB = 1024 * 1024;
  it('without a length is cut off as soon as it passes the limit', async () => {
    store('https://a.test/1.png', { chunks: Array(20).fill(MB) });
    expect(await statusOf(thumbOf('https://a.test/1.png'))).toBe(404);
    expect([made[0]!.aborted, made[0]!.sent]).toEqual([true, 3 * MB]);
  });
  it('that says so is not read at all', async () => {
    store('https://a.test/1.png', { headers: { ...PNG, 'content-length': String(THUMB_MAX_BYTES + 1) }, chunks: [MB] });
    expect(await statusOf(thumbOf('https://a.test/1.png'))).toBe(404);
    expect([made[0]!.aborted, made[0]!.sent]).toEqual([true, 0]);
  });
  it('begins one byte after it', async () => {
    store('https://a.test/1.png', { chunks: [MB, MB] });
    store('https://a.test/2.png', { chunks: [MB, MB, 1] });
    expect([await statusOf(thumbOf('https://a.test/1.png')), await statusOf(thumbOf('https://a.test/2.png'))]).toEqual([200, 404]);
  });
});

it('gives a picture ten seconds in all, its redirects and body included', async () => {
  vi.useFakeTimers();
  store('https://a.test/1.png', { to: 'http://a.test/2.png' });
  store('https://a.test/2.png', { open: true });
  let status = 0;
  void statusOf(thumbOf('https://a.test/1.png')).then((s) => (status = s));
  await vi.advanceTimersByTimeAsync(THUMB_TIMEOUT_MS - 1);
  expect([status, made.map((r) => r.aborted)]).toEqual([0, [true, false]]);
  await vi.advanceTimersByTimeAsync(1);
  expect([status, made.map((r) => r.aborted)]).toEqual([404, [true, true]]);
});
