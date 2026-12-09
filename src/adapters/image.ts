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

/** Thumbnail address of an <img>: srcset first (MagBoss puts w=3840 in src), then src, then data-src. */
export function imageFromImg(img: Element | null, pageUrl: string): string | undefined {
  if (!img) return undefined;
  const srcset = img.getAttribute('srcset');
  const fromSet = srcset ? absolute(fromSrcset(srcset), pageUrl) : undefined;
  if (fromSet) return fromSet;
  return absolute(img.getAttribute('src'), pageUrl) ?? absolute(img.getAttribute('data-src'), pageUrl);
}

/** Thumbnail address from a `background-image: url(...)` in the element's style attribute. */
export function imageFromBackground(el: Element | null, pageUrl: string): string | undefined {
  const style = el?.getAttribute('style');
  const match = style ? /background-image\s*:\s*url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/i.exec(style) : null;
  return absolute(match?.[1] ?? match?.[2] ?? match?.[3], pageUrl);
}
