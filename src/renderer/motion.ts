// Moves the results from where they were to where they are, instead of letting a redraw jump.
// Around every redraw: snapshot() before, play() after. Rows that stayed slide, new ones fade in,
// removed ones fade out as copies laid over the list.

const MOVE_MS = 200;
const ENTER_MS = 160;
const LEAVE_MS = 140;
const EASE = 'cubic-bezier(0.2, 0, 0, 1)';
/** A redraw that removes more rows than fit on a screen needs no more copies than that. */
const MAX_GHOSTS = 60;

const ROWS = 'table.sheet:not(.ghost) tr.result';

export interface Snapshot {
  rows: Map<HTMLElement, DOMRect>;
  /** Section headings by quality: they are drawn anew each time, so the element is no key. */
  heads: Map<string, DOMRect>;
}

/** Off where the browser cannot animate (tests) and where the user asked the system for less motion. */
export function motionEnabled(): boolean {
  if (typeof Element.prototype.animate !== 'function') return false;
  return !(typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

const headKey = (head: HTMLElement): string => head.closest<HTMLElement>('.sec')?.dataset['quality'] ?? '';

/** Where the rows and the section headings are now; null when nothing is going to move. */
export function snapshot(container: HTMLElement): Snapshot | null {
  if (!motionEnabled()) return null;
  const rows = new Map<HTMLElement, DOMRect>();
  for (const row of container.querySelectorAll<HTMLElement>(ROWS)) rows.set(row, row.getBoundingClientRect());
  const heads = new Map<string, DOMRect>();
  for (const head of container.querySelectorAll<HTMLElement>('.sec-head')) heads.set(headKey(head), head.getBoundingClientRect());
  return { rows, heads };
}

const onScreen = (rect: DOMRect): boolean => rect.bottom > 0 && rect.top < window.innerHeight && rect.height > 0;

function stop(node: HTMLElement): void {
  for (const animation of node.getAnimations?.() ?? []) animation.cancel();
}

/** Slides the node from its old place; false when it did not move or neither place can be seen. */
function slide(node: HTMLElement, from: DOMRect): boolean {
  const to = node.getBoundingClientRect();
  const dx = from.left - to.left;
  const dy = from.top - to.top;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return false;
  if (!onScreen(from) && !onScreen(to)) return false;
  node.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0px, 0px)' }], { duration: MOVE_MS, easing: EASE });
  return true;
}

/** A copy of a removed row, laid where the row was, fading out; it takes no clicks, focus or part in the page's meaning. */
function fadeOut(container: HTMLElement, row: HTMLElement, at: DOMRect, origin: DOMRect): void {
  const ghost = document.createElement('table');
  ghost.className = 'sheet ghost';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  ghost.style.left = `${at.left - origin.left}px`;
  ghost.style.top = `${at.top - origin.top}px`;
  ghost.style.width = `${at.width}px`;
  ghost.style.height = `${at.height}px`;
  const body = document.createElement('tbody');
  body.append(row.cloneNode(true));
  ghost.append(body);
  container.append(ghost);
  const done = (): void => ghost.remove();
  ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: LEAVE_MS, easing: 'linear' }).finished.then(done, done);
}

/** After the redraw: animates the difference from the snapshot taken before it. */
export function play(container: HTMLElement, before: Snapshot | null): void {
  if (before === null || !motionEnabled()) return;
  const rows = [...container.querySelectorAll<HTMLElement>(ROWS)];
  const heads = [...container.querySelectorAll<HTMLElement>('.sec-head')];
  // Animations still running hold the nodes away from their new places; the snapshot already has where they were seen.
  for (const node of [...rows, ...heads]) stop(node);

  for (const row of rows) {
    const from = before.rows.get(row);
    if (from) slide(row, from);
    else if (onScreen(row.getBoundingClientRect())) row.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ENTER_MS, easing: 'ease-out' });
  }
  for (const head of heads) {
    const from = before.heads.get(headKey(head));
    if (from) slide(head, from);
  }

  const kept = new Set(rows);
  const origin = container.getBoundingClientRect();
  let ghosts = 0;
  for (const [row, at] of before.rows) {
    if (kept.has(row) || !onScreen(at)) continue;
    if (++ghosts > MAX_GHOSTS) break;
    fadeOut(container, row, at, origin);
  }
}
