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
 * Loads the thumbnails inside `container` only when their row comes near the visible part of the window,
 * so a long list does not fetch every picture at once. The observer is rooted at the viewport, not at an
 * element: which element scrolls the results depends on the layout (the main column, or the whole page
 * in a narrow window), and the viewport accounts for either.
 * Each call replaces the previous observer: the results are re-rendered as a whole.
 */
export function observeThumbs(container: HTMLElement): void {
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
    // scrollMargin widens the scrolling ancestors' edges as rootMargin widens the viewport's.
    { root: null, rootMargin: '200px', scrollMargin: '200px' },
  );
  current = observer;

  for (const img of container.querySelectorAll<HTMLImageElement>('img[data-thumb]:not([src])')) {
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
