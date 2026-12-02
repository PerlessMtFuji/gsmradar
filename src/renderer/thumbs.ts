let current: IntersectionObserver | null = null;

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
    img.addEventListener('error', () => img.closest('td.thumb')?.classList.add('thumb-missing'), { once: true });
    observer.observe(img);
  }
}
