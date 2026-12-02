import { protocol, session } from 'electron';
import {
  createLru,
  THUMB_CACHE_SIZE,
  THUMB_MAX_BYTES,
  THUMB_SCHEME,
  THUMB_TIMEOUT_MS,
  type ThumbRegistry,
} from '../core/thumbnails';
import { prepareStoreSession } from './electronDriver';

interface Thumb { bytes: ArrayBuffer; type: string }

/** Must run before `app.whenReady()`. */
export function registerThumbScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: THUMB_SCHEME, privileges: { standard: true, secure: true } }]);
}

const notFound = (): Response => new Response(null, { status: 404 });

/** Fetches through the store's own session (its cookies and user agent); null when it is not a usable image. */
async function fetchThumb(storeId: string, url: string, referer: string): Promise<Thumb | null> {
  const res = await prepareStoreSession(storeId).fetch(url, {
    headers: { Referer: referer },
    signal: AbortSignal.timeout(THUMB_TIMEOUT_MS),
  });
  const type = res.headers.get('content-type') ?? '';
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (!res.ok || !type.startsWith('image/') || declared > THUMB_MAX_BYTES) {
    void res.body?.cancel().catch(() => undefined);
    return null;
  }
  const bytes = await res.arrayBuffer();
  return bytes.byteLength > THUMB_MAX_BYTES ? null : { bytes, type };
}

/** Serves `thumb://t/<token>` to the main window, which uses the default session. Call after `app.whenReady()`. */
export function serveThumbnails(registry: ThumbRegistry, homeUrlOf: (storeId: string) => string): void {
  const cache = createLru<Thumb>(THUMB_CACHE_SIZE);
  session.defaultSession.protocol.handle(THUMB_SCHEME, async (request) => {
    try {
      const thumbUrl = request.url;
      const target = registry.resolve(thumbUrl);
      if (!target || registry.hasFailed(thumbUrl)) return notFound();
      let thumb = cache.get(thumbUrl);
      if (!thumb) {
        thumb = (await fetchThumb(target.storeId, target.url, homeUrlOf(target.storeId)).catch(() => null)) ?? undefined;
        if (!thumb) {
          registry.markFailed(thumbUrl);
          return notFound();
        }
        cache.set(thumbUrl, thumb);
      }
      return new Response(thumb.bytes, { headers: { 'content-type': thumb.type } });
    } catch {
      return notFound();
    }
  });
}
