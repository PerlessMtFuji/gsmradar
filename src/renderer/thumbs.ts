let current: IntersectionObserver | null = null;
// Thumbnails that already loaded / failed, so a re-render does not blank them again.
const loaded = new Set<string>();
const failed = new Set<string>();

/** Forget what loaded or failed; a new search starts from scratch. */
export function resetThumbCache(): void {
  loaded.clear();
  failed.clear();
}

/**
 * Loads thumbnails only when their row comes near the visible part of `root`
 * (the scrolling results pane), so a long list does not fetch every picture at once.
 * Each call replaces the previous observer: the results are re-rendered as a whole.
 */
export function observeThumbs(root: HTMLElement): void {
  current?.disconnect();
  current = null;
  // Not available outside a browser (jsdom tests); thumbnails then simply stay unloaded.
  if (typeof IntersectionObserver === 'undefined') return;

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const img = entry.target as HTMLImageElement;
        observer.unobserve(img);
        const src = img.dataset['thumb'];
        if (src) img.src = src;
      }
    },
    { root, rootMargin: '200px' },
  );
  current = observer;

  for (const img of root.querySelectorAll<HTMLImageElement>('img[data-thumb]:not([src])')) {
    const src = img.dataset['thumb'];
    if (!src) continue;
    if (loaded.has(src)) {
      img.src = src;
      continue;
    }
    if (failed.has(src)) {
      img.closest('td.thumb')?.classList.add('thumb-missing');
      continue;
    }
    img.addEventListener('load', () => loaded.add(src), { once: true });
    img.addEventListener(
      'error',
      () => {
        failed.add(src);
        img.closest('td.thumb')?.classList.add('thumb-missing');
      },
      { once: true },
    );
    observer.observe(img);
  }
}
