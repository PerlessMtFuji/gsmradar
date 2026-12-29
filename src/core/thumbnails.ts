import { randomUUID } from 'node:crypto';
import type { StoreUpdate } from '../shared/types';
import { secureStoreUrl } from './storeUrl';

export const THUMB_SCHEME = 'thumb';
export const THUMB_MAX_BYTES = 2 * 1024 * 1024;
/** For the whole picture: redirects, headers and body. */
export const THUMB_TIMEOUT_MS = 10_000;
export const THUMB_MAX_REDIRECTS = 3;
export const THUMB_CACHE_SIZE = 300;

const PREFIX = `${THUMB_SCHEME}://t/`;

export interface ThumbTarget { storeId: string; url: string }

/**
 * Referer for a thumbnail request: the store's origin only. Chromium blocks a request
 * (ERR_BLOCKED_BY_CLIENT) whose hand-set Referer carries a path to another site, as
 * Mobileparts' home page `/pl` did for images on images.mobileparts.shop.
 */
export const thumbReferer = (homeUrl: string): string => `${new URL(homeUrl).origin}/`;

export interface ThumbRegistry {
  /** Zwraca `thumb://t/<żeton>` albo null, gdy adres nie jest ze sklepu. Adres `http` staje się `https`. Ten sam (storeId,url) → ten sam żeton. */
  register(storeId: string, homeUrl: string, url: string): string | null;
  resolve(thumbUrl: string): ThumbTarget | undefined;
  markFailed(thumbUrl: string): void;
  hasFailed(thumbUrl: string): boolean;
  clear(): void;
}

export function createThumbRegistry(newToken: () => string = () => randomUUID()): ThumbRegistry {
  const byThumb = new Map<string, ThumbTarget>();
  const byKey = new Map<string, string>();
  const failed = new Set<string>();
  return {
    register(storeId, homeUrl, url) {
      const secure = secureStoreUrl(homeUrl, url);
      if (secure === null) return null;
      const key = `${storeId}\n${secure}`;
      const known = byKey.get(key);
      if (known) return known;
      const thumb = PREFIX + newToken();
      byKey.set(key, thumb);
      byThumb.set(thumb, { storeId, url: secure });
      return thumb;
    },
    resolve: (thumbUrl) => byThumb.get(thumbUrl),
    markFailed(thumbUrl) {
      if (byThumb.has(thumbUrl)) failed.add(thumbUrl);
    },
    hasFailed: (thumbUrl) => failed.has(thumbUrl),
    clear() {
      byThumb.clear();
      byKey.clear();
      failed.clear();
    },
  };
}

/** Kopia aktualizacji, w której każde imageUrl to `thumb://t/<żeton>` albo jest usunięte. */
export function withThumbnails(update: StoreUpdate, registry: ThumbRegistry, homeUrl: string): StoreUpdate {
  return {
    ...update,
    products: update.products.map((p) => {
      const { imageUrl, ...rest } = p;
      const thumb = imageUrl ? registry.register(update.storeId, homeUrl, imageUrl) : null;
      return thumb ? { ...rest, imageUrl: thumb } : rest;
    }),
  };
}

export interface Lru<V> { get(k: string): V | undefined; set(k: string, v: V): void; readonly size: number }

export function createLru<V>(max: number): Lru<V> {
  const map = new Map<string, V>();
  return {
    get(k) {
      if (!map.has(k)) return undefined;
      const v = map.get(k) as V;
      map.delete(k);
      map.set(k, v);
      return v;
    },
    set(k, v) {
      map.delete(k);
      map.set(k, v);
      while (map.size > max) map.delete(map.keys().next().value as string);
    },
    get size() { return map.size; },
  };
}

export type SingleFlight<V> = (key: string, load: () => Promise<V>) => Promise<V>;

/** Concurrent calls with the same key share one `load`; the key is forgotten once it settles. */
export function createSingleFlight<V>(): SingleFlight<V> {
  const inflight = new Map<string, Promise<V>>();
  return (key, load) => {
    const running = inflight.get(key);
    if (running) return running;
    const p = load().finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  };
}
