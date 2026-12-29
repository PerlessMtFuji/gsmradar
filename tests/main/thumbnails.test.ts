import { beforeEach, expect, it, vi } from 'vitest';
import { createThumbRegistry } from '../../src/core/thumbnails';

type Handler = (request: { url: string }) => Promise<Response>;
const { fetched, handlers } = vi.hoisted(() => ({ fetched: [] as string[], handlers: [] as unknown[] }));

vi.mock('electron', () => ({
  protocol: {},
  BrowserWindow: class {},
  WebContentsView: class {},
  session: {
    defaultSession: { protocol: { handle: (_scheme: string, handler: unknown) => void handlers.push(handler) } },
    fromPartition: (name: string) => ({
      getUserAgent: () => '',
      setUserAgent() {},
      setPermissionRequestHandler() {},
      setPermissionCheckHandler() {},
      on() {},
      fetch: async (url: string) => {
        fetched.push(`${name} ${url}`);
        return new Response('obraz', { headers: { 'content-type': 'image/png' } });
      },
    }),
  },
}));

const { serveThumbnails } = await import('../../src/main/thumbnails');

beforeEach(() => {
  fetched.length = 0;
});

it('gives no picture of a store whose session waits to be cleared, not even one it already has', async () => {
  const thumbs = createThumbRegistry();
  const busy = new Set<string>();
  serveThumbnails(thumbs, (id) => `https://${id}.test/`, (id) => busy.has(id));
  const ask = async (thumb: string): Promise<number> => (await (handlers.at(-1) as Handler)({ url: thumb })).status;
  const [one, two, other] = [['a', '1.png'], ['a', '2.png'], ['b', '1.png']].map(([id, name]) => thumbs.register(id!, `https://${id}.test/`, `https://${id}.test/${name}`)!);
  expect(await ask(one!)).toBe(200);
  busy.add('a');
  expect([await ask(one!), await ask(two!), await ask(other!)]).toEqual([404, 404, 200]);
  expect(fetched).toEqual(['persist:store-a https://a.test/1.png', 'persist:store-b https://b.test/1.png']);
  // Once the session is clean, a picture not asked of the store before may be.
  busy.clear();
  expect(await ask(two!)).toBe(200);
});
