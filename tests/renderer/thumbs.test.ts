// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { observeThumbs, resetThumbCache } from '../../src/renderer/thumbs';

let observed: Element[];
beforeEach(() => {
  observed = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe(el: Element) { observed.push(el); }
      unobserve() {}
      disconnect() {}
    },
  );
  resetThumbCache();
});
afterEach(() => vi.unstubAllGlobals());

function render(url: string): { root: HTMLElement; img: HTMLImageElement; cell: HTMLElement } {
  const root = document.createElement('div');
  root.innerHTML = `<table><tr><td class="thumb"><img data-thumb="${url}"></td></tr></table>`;
  return { root, img: root.querySelector('img')!, cell: root.querySelector('td')! };
}

describe('observeThumbs', () => {
  it('observes a new thumbnail without loading it', () => {
    const { root, img } = render('thumb://t/a');
    observeThumbs(root);
    expect(observed).toEqual([img]);
    expect(img.getAttribute('src')).toBeNull();
  });
  it('sets src at once for a thumbnail that already loaded', () => {
    const first = render('thumb://t/a');
    observeThumbs(first.root);
    first.img.dispatchEvent(new Event('load'));
    const again = render('thumb://t/a');
    observed = [];
    observeThumbs(again.root);
    expect(again.img.getAttribute('src')).toBe('thumb://t/a');
    expect(observed).toEqual([]);
  });
  it('marks a failed thumbnail missing at once', () => {
    const first = render('thumb://t/b');
    observeThumbs(first.root);
    first.img.dispatchEvent(new Event('error'));
    const again = render('thumb://t/b');
    observed = [];
    observeThumbs(again.root);
    expect(again.cell.classList.contains('thumb-missing')).toBe(true);
    expect(observed).toEqual([]);
  });
  it('forgets everything on reset', () => {
    const first = render('thumb://t/a');
    observeThumbs(first.root);
    first.img.dispatchEvent(new Event('load'));
    resetThumbCache();
    const again = render('thumb://t/a');
    observeThumbs(again.root);
    expect(again.img.getAttribute('src')).toBeNull();
    expect(observed).toContain(again.img);
  });
});
