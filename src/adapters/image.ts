const MIN_WIDTH = 128;

/** Absolute http(s) address, or undefined for empty, data:, placeholder or unparsable values. */
function absolute(raw: string | null | undefined, pageUrl: string): string | undefined {
  const value = raw?.trim();
  if (!value || /^data:/i.test(value) || value.includes('brak-zdjecia')) return undefined;
  try {
    const url = new URL(value, pageUrl);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** What relative addresses on the page resolve against: its <base href> when it has one (Telehurt), else the page. */
function baseOf(el: Element, pageUrl: string): string {
  const href = el.ownerDocument.querySelector('base[href]')?.getAttribute('href');
  if (!href) return pageUrl;
  try {
    return new URL(href, pageUrl).href;
  } catch {
    return pageUrl;
  }
}

/** Smallest candidate of at least 128w; the largest one when all are smaller; a lone bare address as is. */
function fromSrcset(srcset: string): string | undefined {
  const lone = srcset.trim();
  if (lone && !/[\s,]/.test(lone)) return lone; // GSMOK: <source srcset="…webp"> without a width

  const candidates = srcset
    .split(/,\s+/)
    .map((part) => part.trim().split(/\s+/))
    .map(([url, descriptor]) => ({ url: url ?? '', width: /^(\d+)w$/.exec(descriptor ?? '')?.[1] }))
    .flatMap((c) => (c.url && c.width ? [{ url: c.url, width: Number(c.width) }] : []))
    .sort((a, b) => a.width - b.width);
  return (candidates.find((c) => c.width >= MIN_WIDTH) ?? candidates[candidates.length - 1])?.url;
}

/**
 * Thumbnail address of an <img>: srcset first (MagBoss puts w=3840 in src), then data-src or data-src-original, then
 * src. A lazy-loaded picture keeps its real address there while src is still a placeholder: loader.gif on Telesalon
 * (data-src) and Techpolis (data-src-original).
 */
export function imageFromImg(img: Element | null, pageUrl: string): string | undefined {
  if (!img) return undefined;
  const base = baseOf(img, pageUrl);
  const srcset = img.getAttribute('srcset');
  const fromSet = srcset ? absolute(fromSrcset(srcset), base) : undefined;
  if (fromSet) return fromSet;
  return (
    absolute(img.getAttribute('data-src'), base) ??
    absolute(img.getAttribute('data-src-original'), base) ??
    absolute(img.getAttribute('src'), base)
  );
}

/** Thumbnail address from a `background-image: url(...)` in the element's style attribute. */
export function imageFromBackground(el: Element | null, pageUrl: string): string | undefined {
  const style = el?.getAttribute('style');
  const match = style ? /background-image\s*:\s*url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/i.exec(style) : null;
  return el ? absolute(match?.[1] ?? match?.[2] ?? match?.[3], baseOf(el, pageUrl)) : undefined;
}
