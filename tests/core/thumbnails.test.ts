import { describe, expect, it } from 'vitest';
import { createLru, createSingleFlight, createThumbRegistry, thumbReferer, withThumbnails } from '../../src/core/thumbnails';
import type { StoreUpdate } from '../../src/shared/types';

const MB = 'https://magboss.pl/';

describe('thumb registry', () => {
  it('registers a store url and resolves it', () => {
    const r = createThumbRegistry();
    const url = 'https://magboss.pl/_next/image?url=x&w=128';
    const t = r.register('magboss', MB, url);
    expect(t).not.toBeNull();
    expect(t!.startsWith('thumb://t/')).toBe(true);
    expect(r.resolve(t!)).toEqual({ storeId: 'magboss', url });
  });
  it('accepts subdomains', () => {
    const r = createThumbRegistry();
    expect(r.register('mobilesentrix', 'https://www.mobilesentrix.eu/', 'https://static.mobilesentrix.eu/a.webp')).not.toBeNull();
  });
  it('rejects foreign hosts and non-http schemes', () => {
    const r = createThumbRegistry();
    expect(r.register('magboss', MB, 'https://evil.example/a.png')).toBeNull();
    expect(r.register('magboss', MB, 'data:image/png;base64,AAAA')).toBeNull();
    expect(r.register('magboss', MB, 'javascript:alert(1)')).toBeNull();
  });
  it('gives the same token for the same address', () => {
    const r = createThumbRegistry();
    const u = 'https://magboss.pl/a.png';
    expect(r.register('magboss', MB, u)).toBe(r.register('magboss', MB, u));
  });
  it('keeps every address over https, without a user name and password', () => {
    const r = createThumbRegistry();
    const t = r.register('magboss', MB, 'http://ktos:haslo@magboss.pl/a.png')!;
    expect(r.resolve(t)).toEqual({ storeId: 'magboss', url: 'https://magboss.pl/a.png' });
    expect(r.register('magboss', MB, 'https://magboss.pl/a.png')).toBe(t);
    expect(r.register('magboss', MB, 'http://magboss.pl:8080/a.png')).toBeNull();
  });
  it('forgets on clear and tracks failures', () => {
    const r = createThumbRegistry();
    expect(r.resolve('thumb://t/nieznany')).toBeUndefined();
    const t = r.register('magboss', MB, 'https://magboss.pl/a.png')!;
    r.markFailed(t);
    expect(r.hasFailed(t)).toBe(true);
    r.clear();
    expect(r.resolve(t)).toBeUndefined();
    expect(r.hasFailed(t)).toBe(false);
  });
});

describe('withThumbnails', () => {
  it('replaces imageUrl, drops invalid ones and does not mutate', () => {
    const r = createThumbRegistry();
    const update = {
      searchId: 1, storeId: 'magboss', status: { state: 'ok' },
      products: [
        { title: 'A', imageUrl: 'https://magboss.pl/a.png' },
        { title: 'B', imageUrl: 'https://evil.example/b.png' },
        { title: 'C' },
      ],
    } as unknown as StoreUpdate;
    const snapshot = JSON.parse(JSON.stringify(update));
    const out = withThumbnails(update, r, MB);
    expect(update).toEqual(snapshot);
    expect(out).not.toBe(update);
    expect(out.products[0]!.imageUrl!.startsWith('thumb://t/')).toBe(true);
    expect(out.products[0]!.title).toBe('A');
    expect('imageUrl' in out.products[1]!).toBe(false);
    expect('imageUrl' in out.products[2]!).toBe(false);
    expect(out.searchId).toBe(1);
  });
});

describe('createLru', () => {
  it('evicts the least recently used', () => {
    const l = createLru<number>(2);
    l.set('a', 1); l.set('b', 2); l.get('a'); l.set('c', 3);
    expect(l.get('b')).toBeUndefined();
    expect(l.get('a')).toBe(1);
    expect(l.get('c')).toBe(3);
    expect(l.size).toBe(2);
  });
});

describe('single flight', () => {
  it('runs the loader once for concurrent calls with the same key', async () => {
    const once = createSingleFlight<string>();
    let calls = 0;
    let release!: (v: string) => void;
    const loader = () => { calls++; return new Promise<string>((r) => { release = r; }); };
    const a = once('k', loader);
    const b = once('k', loader);
    release('img');
    expect(await Promise.all([a, b])).toEqual(['img', 'img']);
    expect(calls).toBe(1);
  });

  it('forgets a key once it settles, also after a rejection', async () => {
    const once = createSingleFlight<string>();
    let calls = 0;
    await expect(once('k', async () => { calls++; throw new Error('x'); })).rejects.toThrow('x');
    expect(await once('k', async () => { calls++; return 'ok'; })).toBe('ok');
    expect(calls).toBe(2);
  });

  it('keeps different keys apart', async () => {
    const once = createSingleFlight<string>();
    const [a, b] = await Promise.all([once('a', async () => 'A'), once('b', async () => 'B')]);
    expect([a, b]).toEqual(['A', 'B']);
  });
});

describe('thumbReferer', () => {
  it('sends only the store origin, which Chromium accepts for a cross-site image', () => {
    expect(thumbReferer('https://www.mobileparts.shop/pl')).toBe('https://www.mobileparts.shop/');
    expect(thumbReferer('https://magboss.pl/')).toBe('https://magboss.pl/');
  });
});
