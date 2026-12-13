// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { motionEnabled, play, snapshot } from '../../src/renderer/motion';

const places = new Map<Element, { top: number; left: number }>();
const rect = (top: number, left = 0): DOMRect => ({ top, left, bottom: top + 50, right: left + 400, width: 400, height: 50, x: left, y: top, toJSON: () => ({}) });

function list(...urls: string[]): HTMLElement {
  const container = document.createElement('div');
  const sec = document.createElement('section');
  sec.className = 'sec';
  sec.dataset['quality'] = 'zamiennik';
  const head = document.createElement('button');
  head.className = 'sec-head';
  const table = document.createElement('table');
  table.className = 'sheet';
  const body = document.createElement('tbody');
  for (const url of urls) {
    const tr = document.createElement('tr');
    tr.className = 'result';
    tr.dataset['url'] = url;
    body.append(tr);
  }
  table.append(body);
  sec.append(head, table);
  container.append(sec);
  document.body.replaceChildren(container);
  return container;
}
const rowOf = (container: HTMLElement, url: string) =>
  [...container.querySelectorAll<HTMLElement>('table.sheet:not(.ghost) tr.result')].find((tr) => tr.dataset['url'] === url)!;
const place = (node: Element, top: number) => places.set(node, { top, left: 0 });

describe('without a browser that animates', () => {
  it('takes no snapshot and leaves the list alone', () => {
    const container = list('a', 'b');
    expect(motionEnabled()).toBe(false);
    expect(snapshot(container)).toBeNull();
    const html = container.innerHTML;
    play(container, null);
    expect(container.innerHTML).toBe(html);
  });
});

describe('with animations', () => {
  let animate: ReturnType<typeof vi.fn>;
  let reduced = false;

  beforeEach(() => {
    places.clear();
    reduced = false;
    animate = vi.fn(() => ({ finished: new Promise(() => undefined), cancel: () => undefined }));
    Element.prototype.animate = animate as unknown as Element['animate'];
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const at = places.get(this);
      return at ? rect(at.top, at.left) : rect(0);
    });
    window.matchMedia = ((query: string) => ({ matches: reduced && query.includes('reduce') })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete (Element.prototype as { animate?: unknown }).animate;
  });

  const animationsOf = (node: Element) => animate.mock.contexts.map((ctx, i) => (ctx === node ? animate.mock.calls[i]![0] : null)).filter(Boolean);

  it('slides a row that stayed from where it was', () => {
    const container = list('a', 'b');
    const a = rowOf(container, 'a');
    const b = rowOf(container, 'b');
    place(a, 100);
    place(b, 150);
    const before = snapshot(container);
    place(a, 200);
    play(container, before);
    expect(animationsOf(a)).toEqual([[{ transform: 'translate(0px, -100px)' }, { transform: 'translate(0px, 0px)' }]]);
    // A row that did not move is left alone.
    expect(animationsOf(b)).toEqual([]);
  });

  it('fades in a row that was not there', () => {
    const container = list('a');
    place(rowOf(container, 'a'), 100);
    const before = snapshot(container);
    const fresh = document.createElement('tr');
    fresh.className = 'result';
    fresh.dataset['url'] = 'new';
    container.querySelector('tbody')!.append(fresh);
    place(fresh, 150);
    play(container, before);
    expect(animationsOf(fresh)).toEqual([[{ opacity: 0 }, { opacity: 1 }]]);
  });

  it('lays a fading copy where a removed row was, out of reach of mouse, keyboard and screen readers', () => {
    const container = list('a', 'b');
    place(container, 40);
    place(rowOf(container, 'b'), 150);
    const before = snapshot(container);
    rowOf(container, 'b').remove();
    play(container, before);
    const ghost = container.querySelector<HTMLElement>('table.sheet.ghost')!;
    expect(ghost.querySelector('tr.result')?.getAttribute('data-url')).toBe('b');
    expect(ghost.getAttribute('aria-hidden')).toBe('true');
    expect(ghost.inert).toBe(true);
    expect(ghost.style.top).toBe('110px');
    expect(animationsOf(ghost)).toEqual([[{ opacity: 1 }, { opacity: 0 }]]);
    // The copy is not an offer: the next snapshot does not see it.
    expect(snapshot(container)!.rows.size).toBe(1);
  });

  it('leaves alone what cannot be seen before or after', () => {
    const container = list('a', 'b');
    const a = rowOf(container, 'a');
    place(a, 5000);
    place(rowOf(container, 'b'), 6000);
    const before = snapshot(container);
    place(a, 7000);
    rowOf(container, 'b').remove();
    play(container, before);
    expect(animate).not.toHaveBeenCalled();
    expect(container.querySelector('.ghost')).toBeNull();
  });

  it('slides a section heading, found by its quality', () => {
    const container = list('a');
    place(container.querySelector('.sec-head')!, 300);
    const before = snapshot(container);
    const again = list('a');
    place(again.querySelector('.sec-head')!, 100);
    play(again, before);
    expect(animationsOf(again.querySelector('.sec-head')!)).toEqual([[{ transform: 'translate(0px, 200px)' }, { transform: 'translate(0px, 0px)' }]]);
  });

  it('does nothing when the system asks for less motion', () => {
    reduced = true;
    expect(snapshot(list('a'))).toBeNull();
  });
});
