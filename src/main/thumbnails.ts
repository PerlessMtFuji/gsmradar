import { net, session, type ClientRequest } from 'electron';
import {
  createLru,
  createSingleFlight,
  THUMB_CACHE_SIZE,
  THUMB_MAX_BYTES,
  THUMB_MAX_REDIRECTS,
  THUMB_SCHEME,
  THUMB_TIMEOUT_MS,
  thumbReferer,
  type ThumbRegistry,
} from '../core/thumbnails';
import { secureStoreUrl } from '../core/storeUrl';
import { prepareStoreSession } from './electronDriver';

interface Thumb { bytes: Buffer<ArrayBuffer>; type: string }

const notFound = (): Response => new Response(null, { status: 404 });

/** Requests for pictures that have not ended yet. */
const underWay = new Set<{ storeId: string; stop: () => void }>();

/** Ends the store's requests for pictures at once; call when its session is about to be cleared. */
export function stopThumbnails(storeId: string): void {
  for (const request of [...underWay]) if (request.storeId === storeId) request.stop();
}

/**
 * Fetches through the store's own session (its cookies and user agent); null when it is not a usable image.
 * Every address is judged before it is asked, also one the store redirects to, and a picture over the limit is cut off.
 */
async function fetchThumb(storeId: string, url: string, homeUrl: string): Promise<Thumb | null> {
  const referer = thumbReferer(homeUrl);
  return new Promise((resolve) => {
    let request: ClientRequest | undefined;
    let redirects = 0;
    let ended = false;
    const end = (thumb: Thumb | null): void => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      underWay.delete(entry);
      if (!thumb) request?.abort();
      resolve(thumb);
    };
    const giveUp = (): void => end(null);
    const timer = setTimeout(giveUp, THUMB_TIMEOUT_MS);
    const entry = { storeId, stop: giveUp };
    underWay.add(entry);

    const ask = (address: string): void => {
      try {
        send(address);
      } catch {
        // Thrown from inside an event nobody would catch it.
        giveUp();
      }
    };
    const send = (address: string): void => {
      const asked = net.request({ url: address, session: prepareStoreSession(storeId), useSessionCookies: true, redirect: 'manual' });
      request = asked;
      asked.setHeader('Referer', referer);
      // A request left for another address has nothing more to say.
      asked.on('error', () => void (request === asked && giveUp()));
      asked.on('redirect', (_status, _method, to) => {
        const next = redirects < THUMB_MAX_REDIRECTS ? secureStoreUrl(homeUrl, to) : null;
        if (ended || next === null) return giveUp();
        redirects += 1;
        if (next === to) return asked.followRedirect();
        // Electron follows only to the very address the store gave, here one with http or a user name.
        ask(next);
        asked.abort();
      });
      asked.on('response', (response) => {
        response.on('error', giveUp);
        const type = String(response.headers['content-type'] ?? '');
        const declared = Number(response.headers['content-length'] ?? 0);
        const ok = response.statusCode >= 200 && response.statusCode < 300;
        if (!ok || !type.startsWith('image/') || declared > THUMB_MAX_BYTES) return giveUp();
        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk) => {
          size += chunk.byteLength;
          if (size > THUMB_MAX_BYTES) giveUp();
          else if (!ended) chunks.push(chunk);
        });
        response.on('end', () => end({ bytes: Buffer.concat(chunks), type }));
      });
      asked.end();
    };
    ask(url);
  });
}

/**
 * Serves `thumb://t/<token>` to the main window, which uses the default session. Call after `app.whenReady()`.
 * A store that is `busy` has no pictures: its session is being cleared.
 */
export function serveThumbnails(registry: ThumbRegistry, homeUrlOf: (storeId: string) => string, busy: (storeId: string) => boolean): void {
  const cache = createLru<Thumb>(THUMB_CACHE_SIZE);
  const once = createSingleFlight<Thumb | null>();
  session.defaultSession.protocol.handle(THUMB_SCHEME, async (request) => {
    try {
      const thumbUrl = request.url;
      const target = registry.resolve(thumbUrl);
      if (!target || busy(target.storeId) || registry.hasFailed(thumbUrl)) return notFound();
      // One store request per token, however many rows show it at once; a failure is not retried.
      const thumb = cache.get(thumbUrl) ?? (await once(thumbUrl, async () => {
        const got = await fetchThumb(target.storeId, target.url, homeUrlOf(target.storeId)).catch(() => null);
        if (got) cache.set(thumbUrl, got);
        // A request ended by the clearing says nothing about the picture.
        else if (!busy(target.storeId)) registry.markFailed(thumbUrl);
        return got;
      }));
      if (!thumb) return notFound();
      return new Response(thumb.bytes, { headers: { 'content-type': thumb.type } });
    } catch {
      return notFound();
    }
  });
}
