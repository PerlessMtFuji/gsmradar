import { protocol, session } from 'electron';
import {
  createLru,
  createSingleFlight,
  THUMB_CACHE_SIZE,
  THUMB_MAX_BYTES,
  THUMB_SCHEME,
  THUMB_TIMEOUT_MS,
  thumbReferer,
  type ThumbRegistry,
} from '../core/thumbnails';
import { isStoreUrl } from '../core/diagnostics';
import { prepareStoreSession } from './electronDriver';

interface Thumb { bytes: ArrayBuffer; type: string }

/** Must run before `app.whenReady()`. */
export function registerThumbScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: THUMB_SCHEME, privileges: { standard: true, secure: true } }]);
}

const notFound = (): Response => new Response(null, { status: 404 });

/** Fetches through the store's own session (its cookies and user agent); null when it is not a usable image. */
async function fetchThumb(storeId: string, url: string, referer: string, homeUrl: string): Promise<Thumb | null> {
  const res = await prepareStoreSession(storeId).fetch(url, {
    // Referer is a forbidden header under the Fetch spec and may be dropped; `referrer` carries it too.
    headers: { Referer: referer },
    referrer: referer,
    signal: AbortSignal.timeout(THUMB_TIMEOUT_MS),
  });
  // A redirect must not lead out of the store.
  if (res.url && !isStoreUrl(homeUrl, res.url)) {
    void res.body?.cancel().catch(() => undefined);
    return null;
  }
  const type = res.headers.get('content-type') ?? '';
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (!res.ok || !type.startsWith('image/') || declared > THUMB_MAX_BYTES) {
    void res.body?.cancel().catch(() => undefined);
    return null;
  }
  const bytes = await res.arrayBuffer();
  return bytes.byteLength > THUMB_MAX_BYTES ? null : { bytes, type };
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
        const home = homeUrlOf(target.storeId);
        const got = await fetchThumb(target.storeId, target.url, thumbReferer(home), home).catch(() => null);
        if (got) cache.set(thumbUrl, got);
        else registry.markFailed(thumbUrl);
        return got;
      }));
      if (!thumb) return notFound();
      return new Response(thumb.bytes, { headers: { 'content-type': thumb.type } });
    } catch {
      return notFound();
    }
  });
}
