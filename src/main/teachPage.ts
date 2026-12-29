// The store page in the wizard window as the teach controller sees it (TeachPage), on an Electron WebContents.
// Everything that touches the page runs in a separate isolated world, so the store's own scripts cannot see or
// change our state; what comes back (a selector, a pick result) is treated as untrusted data. No script looks at what
// is typed into the page.
// The page scripts are self-contained functions turned into strings: they must not use anything from this module.
import { CHALLENGE_SELECTORS, type SearchStart } from '../core/adapter';
import type { PageDriver } from '../core/runner';
import { decideNavigation } from '../core/navPolicy';
import { SearchFieldMissing, type TeachPage } from '../core/teachController';
import { cleanPageUrl } from '../core/storeUrl';
import type { SearchPart } from '../core/teachFlow';
import { MAX_RECIPE_TEXT } from '../shared/recipe';
import { createPageDriver, sendSearchScript } from './electronDriver';
import type { NavGuard } from './navGuard';

/** Our isolated world in the store page; any fixed number other than 0 (the page) and Electron's own 999. */
export const TEACH_WORLD = 1201;
const POLL_MS = 200;
/** How often to look whether the page has finished loading. */
const LOADING_POLL_MS = 50;
/** Pause between the first card appearing and reading the page, as in the runner. */
const SETTLE_MS = 600;
/** How long to wait for the page that the first search leads to. */
const SENT_WAIT_MS = 20_000;

/** State our scripts keep in the isolated world's `window`; gone when the page is replaced. */
interface TeachWorld {
  pick?: 'waiting' | 'picked' | 'cancelled' | 'stopped';
  pickStop?: () => void;
  markStop?: () => void;
}

// --- page scripts -----------------------------------------------------------------------------------------------

/**
 * What the element stamped by the pick is in the store's search: a selector of the field or of the button, or null.
 * The field is never a password, a field of a form that has one, or an account field.
 */
function pointedScript(part: string): string | null {
  const quote = (v: string): string => `"${v.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ')}"`;
  const stable = (v: string | null): v is string => !!v && !/\d{4,}/.test(v) && !/^(data-)?wc-/.test(v);
  const unique = (s: string, el: Element): boolean => {
    try {
      const found = document.querySelectorAll(s);
      return found.length === 1 && found[0] === el;
    } catch {
      return false;
    }
  };
  /** A selector for exactly `el`: its id, its name, or a path from the nearest ancestor with an id. */
  const selectorOf = (el: Element): string => {
    const tag = el.tagName.toLowerCase();
    const id = el.getAttribute('id');
    if (stable(id) && unique(`${tag}[id=${quote(id)}]`, el)) return `${tag}[id=${quote(id)}]`;
    const name = el.getAttribute('name');
    if (name && unique(`${tag}[name=${quote(name)}]`, el)) return `${tag}[name=${quote(name)}]`;
    const parts: string[] = [];
    for (let cur: Element | null = el; cur && cur !== document.documentElement; cur = cur.parentElement) {
      const ctag = cur.tagName.toLowerCase();
      const cid = cur.getAttribute('id');
      if (cur !== el && stable(cid) && document.querySelectorAll(`[id=${quote(cid)}]`).length === 1) {
        const anchored = [`${ctag}[id=${quote(cid)}]`, ...parts].join(' > ');
        if (unique(anchored, el)) return anchored;
      }
      const tagName = cur.tagName;
      const same = cur.parentElement ? [...cur.parentElement.children].filter((c) => c.tagName === tagName) : [];
      parts.unshift(same.length > 1 ? `${ctag}:nth-of-type(${same.indexOf(cur) + 1})` : ctag);
    }
    return ['html', ...parts].join(' > ');
  };
  /** The element as a field the program may type a phrase into, or null. */
  const searchField = (target: Element | null): HTMLInputElement | null => {
    if (!(target instanceof HTMLInputElement)) return null;
    if (target.type !== 'text' && target.type !== 'search') return null;
    const form = target.form;
    if (form && [...form.elements].some((e) => e instanceof HTMLInputElement && e.type === 'password')) return null;
    // A login without a <form>: a password field close by. A field that looks like a search box is exempt,
    // because shop headers often hold both side by side.
    const attr = (n: string): string => target.getAttribute(n) ?? '';
    const looksLikeSearch =
      target.type === 'search' ||
      attr('role').toLowerCase() === 'searchbox' ||
      ['name', 'id', 'placeholder', 'aria-label'].some((n) => /search|szuk|query/i.test(attr(n))) ||
      ['name', 'id'].some((n) => /^[qs]$/i.test(attr(n)));
    let box: Element | null = looksLikeSearch ? null : target;
    for (let i = 0; i < 3 && box; i++) {
      box = box.parentElement;
      if (box && [...box.querySelectorAll('input')].some((e) => e.type === 'password')) return null;
    }
    if (/user|mail|pass|tel|cc-|one-time/i.test(target.getAttribute('autocomplete') ?? '')) return null;
    return target;
  };
  /** The field itself, the field of the clicked label, or the only field inside the clicked frame. */
  const fieldAt = (el: Element): Element | null => {
    if (el instanceof HTMLInputElement) return searchField(el);
    const labelled = el.closest('label')?.control;
    if (labelled) return searchField(labelled);
    const inside = [...el.querySelectorAll('input')].filter((i) => searchField(i) !== null);
    return inside.length === 1 ? inside[0]! : null;
  };
  /** The nearest known button or link; otherwise the clicked element, which may well listen to clicks. */
  const buttonAt = (el: Element): Element | null => {
    const known = el.closest('button, input[type=submit], input[type=image], input[type=button], [role=button], a');
    if (known) return known;
    let plain: Element | null = el;
    while (plain && !(plain instanceof HTMLElement)) plain = plain.parentElement;
    return plain?.matches('html, body, input, textarea, select') ? null : plain;
  };
  const picked = document.querySelector('[data-wc-pick="1"]');
  const el = picked && (part === 'field' ? fieldAt(picked) : buttonAt(picked));
  return el ? selectorOf(el) : null;
}

/** Marks the first card and its fields with boxes in an overlay of our own; the page's elements are not touched. */
function highlightScript(mark: unknown): void {
  const w = window as unknown as { __wcTeach?: TeachWorld };
  const t = (w.__wcTeach ??= {});
  t.markStop?.();
  for (const old of document.querySelectorAll('[data-wc-overlay="mark"]')) old.remove();
  if (!mark || typeof mark !== 'object') return;
  const { card, fields } = mark as { card?: unknown; fields?: unknown };
  if (typeof card !== 'string') return;
  let first: Element | null = null;
  try {
    first = document.querySelector(card);
  } catch {
    return;
  }
  if (!first) return;
  const targets: Array<[Element, boolean]> = [[first, true]];
  for (const f of Array.isArray(fields) ? fields : []) {
    if (typeof f !== 'string' || f === '') continue;
    try {
      const el = first.querySelector(f);
      if (el) targets.push([el, false]);
    } catch {
      // A field the page cannot use: nothing to mark.
    }
  }
  const overlay = document.createElement('div');
  overlay.setAttribute('data-wc-overlay', 'mark');
  overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
  const boxes = targets.map(([el, isCard]): [Element, HTMLElement] => {
    const box = document.createElement('div');
    box.style.cssText = isCard
      ? 'position:fixed;border:3px solid #1f6feb;border-radius:4px;box-sizing:border-box;'
      : 'position:fixed;border:2px solid #e8a400;background:rgba(255,214,0,.25);border-radius:3px;box-sizing:border-box;';
    overlay.append(box);
    return [el, box];
  });
  const place = (): void => {
    for (const [el, box] of boxes) {
      const r = el.getBoundingClientRect();
      const pad = 3;
      box.style.left = `${r.left - pad}px`;
      box.style.top = `${r.top - pad}px`;
      box.style.width = `${r.width + 2 * pad}px`;
      box.style.height = `${r.height + 2 * pad}px`;
    }
  };
  document.documentElement.append(overlay);
  if (typeof first.scrollIntoView === 'function') first.scrollIntoView({ block: 'center' });
  place();
  window.addEventListener('scroll', place, true);
  window.addEventListener('resize', place);
  t.markStop = () => {
    window.removeEventListener('scroll', place, true);
    window.removeEventListener('resize', place);
    overlay.remove();
    t.markStop = undefined;
  };
}

/**
 * Lets the user point at an element: the one under the cursor is outlined, a click stamps it with
 * `data-wc-pick="1"` and reaches nothing on the page; Esc interrupts. Starting again clears the previous pick.
 */
function pickScript(): void {
  const w = window as unknown as { __wcTeach?: TeachWorld };
  const t = (w.__wcTeach ??= {});
  t.pickStop?.();
  t.markStop?.();
  for (const old of document.querySelectorAll('[data-wc-pick]')) old.removeAttribute('data-wc-pick');
  for (const old of document.querySelectorAll('[data-wc-overlay]')) old.remove();
  t.pick = 'waiting';

  const overlay = document.createElement('div');
  overlay.setAttribute('data-wc-overlay', 'pick');
  overlay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
  const box = document.createElement('div');
  box.style.cssText =
    'position:fixed;display:none;border:2px solid #1f6feb;background:rgba(31,111,235,.15);border-radius:3px;box-sizing:border-box;';
  overlay.append(box);
  document.documentElement.append(overlay);

  const show = (e: Event): void => {
    if (!(e.target instanceof Element)) return;
    const r = e.target.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = `${r.left}px`;
    box.style.top = `${r.top}px`;
    box.style.width = `${r.width}px`;
    box.style.height = `${r.height}px`;
  };
  const block = (e: Event): void => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  const blocked = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'auxclick', 'dblclick', 'contextmenu'];
  const stop = (): void => {
    window.removeEventListener('mouseover', show, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('keydown', onKey, true);
    for (const type of blocked) window.removeEventListener(type, block, true);
    overlay.remove();
    t.pickStop = undefined;
  };
  const onClick = (e: MouseEvent): void => {
    block(e);
    if (!(e.target instanceof Element)) return;
    e.target.setAttribute('data-wc-pick', '1');
    stop();
    t.pick = 'picked';
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    block(e);
    stop();
    t.pick = 'cancelled';
  };
  window.addEventListener('mouseover', show, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('keydown', onKey, true);
  for (const type of blocked) window.addEventListener(type, block, true);
  t.pickStop = stop;
}

/** Ends a pick that is still waiting: the page works as usual again and the pick reads 'stopped'. */
function stopPickScript(): void {
  const t = (window as unknown as { __wcTeach?: TeachWorld }).__wcTeach;
  if (!t || t.pick !== 'waiting') return;
  t.pickStop?.();
  t.pick = 'stopped';
}

function pollPickScript(): string {
  return (window as unknown as { __wcTeach?: TeachWorld }).__wcTeach?.pick ?? 'none';
}

/** The page as HTML, with our overlays taken out for the moment of reading. */
function snapshotScript(): string {
  const overlays = [...document.querySelectorAll('[data-wc-overlay]')].map((el) => ({ el, parent: el.parentNode, next: el.nextSibling }));
  for (const o of overlays) o.el.remove();
  try {
    return document.documentElement.outerHTML;
  } finally {
    for (const o of overlays) o.parent?.insertBefore(o.el, o.next);
  }
}

const call = (f: (...args: never[]) => unknown, ...args: string[]): string => `(${f.toString()})(${args.join(',')})`;

export const pageScripts = {
  pointed: (part: SearchPart): string => call(pointedScript, JSON.stringify(part)),
  highlight: (mark: unknown): string => call(highlightScript, JSON.stringify(mark ?? null)),
  pick: call(pickScript),
  stopPick: call(stopPickScript),
  pollPick: call(pollPickScript),
  snapshot: call(snapshotScript),
};

// --- main process side ------------------------------------------------------------------------------------------

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Waits for the product cards, or a verification, until `deadline` (a Date.now() time). Verification first,
 * with the shared bot-check selectors, as the runner does.
 */
export async function waitForCard(
  d: Pick<PageDriver, 'probe'>,
  card: string,
  deadline: number,
): Promise<'results' | 'nothing' | 'challenge'> {
  const challenges = [...CHALLENGE_SELECTORS];
  while (true) {
    const hit = await d.probe([...challenges, card]);
    if (hit !== null && challenges.includes(hit)) return 'challenge';
    if (hit !== null) {
      await sleep(SETTLE_MS);
      return 'results';
    }
    if (Date.now() >= deadline) return 'nothing';
    await sleep(POLL_MS);
  }
}

const NO_CONSENT: ReadonlySet<string> = new Set();

/** Whether `url` is a page of the store over https. A site the user let the store go to (a login service) is not. */
const isStorePage = (homeUrl: string, url: string): boolean => decideNavigation(homeUrl, NO_CONSENT, url).go === 'allow';

/**
 * Lets the program's scripts run only in pages of the store: `run` is called when one is shown, otherwise the promise
 * rejects. Electron holds a script back while a page loads and then runs it in whatever has arrived, so the wait
 * happens here, before the address is checked. Waiting scripts run in the order they came.
 */
export function onlyInStore(wc: Electron.WebContents, homeUrl: string): <T>(run: () => Promise<T>) => Promise<T> {
  let loading: Promise<void> | null = null;
  const isLoading = (): boolean => !wc.isDestroyed() && wc.isLoadingMainFrame();
  const loaded = async (): Promise<void> => {
    while (isLoading()) await sleep(LOADING_POLL_MS);
  };
  return async (run) => {
    if (loading === null && isLoading()) loading = loaded().finally(() => (loading = null));
    if (loading !== null) await loading;
    if (wc.isDestroyed() || !isStorePage(homeUrl, wc.getURL())) throw new Error('not a page of the store');
    return run();
  };
}

/** The wizard's view of the store page in `wc`; `guard` keeps it in the store. */
export function createTeachPage(wc: Electron.WebContents, homeUrl: string, guard: NavGuard): TeachPage {
  const inStore = onlyInStore(wc, homeUrl);
  const driver = createPageDriver(wc, () => {}, guard, (code, userGesture) => inStore(() => wc.executeJavaScript(code, userGesture)));
  const inWorld = (code: string): Promise<unknown> => inStore(() => wc.executeJavaScriptInIsolatedWorld(TEACH_WORLD, [{ code }]));
  /** Where the store wanted to go instead, always over https. */
  const moved = (): { movedTo?: string } => {
    const host = guard.refusedHost();
    return host === null ? {} : { movedTo: `https://${host}/` };
  };

  // --- the first search ---
  /** The field that a freshly opened page did not have: it only comes up once the user opens it. */
  let opened: string | null = null;
  /** The first search was sent, and what it led to has not been looked at yet. */
  let sent = false;
  const awaySinceSent = (): boolean => sent && guard.refusedHost() !== null;
  const send = async (start: SearchStart): Promise<void> => {
    if (start.kind === 'form' && start.inputSelector === opened && guard.refusedHost() === null) {
      if (!(await inStore(() => wc.executeJavaScript(sendSearchScript(start), true)))) throw new SearchFieldMissing();
      return;
    }
    try {
      await driver.start(start);
    } catch (e) {
      if (start.kind !== 'form' || wc.isDestroyed() || guard.refusedHost() !== null || !isStorePage(homeUrl, wc.getURL())) throw e;
      opened = start.inputSelector;
      throw new SearchFieldMissing();
    }
  };

  // --- pointing ---
  let pickToken = 0;

  return {
    async load(url) {
      try {
        await driver.start({ kind: 'url', url });
      } catch {
        return { ok: false, title: '', ...moved() };
      }
      // A page may open and then send the user on by script.
      for (const until = Date.now() + SETTLE_MS; Date.now() < until && guard.refusedHost() === null; ) await sleep(LOADING_POLL_MS);
      if (wc.isDestroyed()) return { ok: false, title: '' };
      const title = wc.getTitle();
      // Without a <title> Chromium reports the address; that is no name. The address is where the store
      // ended up, after any redirect.
      return { ok: true, title: title === wc.getURL() || /^https?:\/\//i.test(title) ? '' : title, url: wc.getURL(), ...moved() };
    },

    async snapshot() {
      let url = '';
      const html = await inStore(() => {
        if (awaySinceSent()) throw new Error('left the store');
        url = wc.getURL();
        return wc.executeJavaScriptInIsolatedWorld(TEACH_WORLD, [{ code: pageScripts.snapshot }]);
      });
      if (typeof html !== 'string') throw new Error('no page');
      return { html, url };
    },

    async pointed(part) {
      let url = '';
      const selector = await inStore(() => {
        url = wc.getURL();
        return wc.executeJavaScriptInIsolatedWorld(TEACH_WORLD, [{ code: pageScripts.pointed(part) }]);
      });
      if (typeof selector !== 'string' || selector === '' || selector.length > MAX_RECIPE_TEXT) return null;
      return { selector, pageUrl: cleanPageUrl(homeUrl, url) };
    },

    async begin(start) {
      sent = true;
      await send(start);
      // The search may open another page, now or after a moment, and that one may want to leave the store.
      const deadline = Date.now() + SENT_WAIT_MS;
      let arrived = false;
      const onReady = (): void => void (arrived = true);
      if (!wc.isDestroyed()) wc.once('dom-ready', onReady);
      for (let quiet = Date.now() + SETTLE_MS; Date.now() < Math.min(quiet, deadline); ) {
        await sleep(LOADING_POLL_MS);
        if (wc.isDestroyed() || guard.refusedHost() !== null || !isStorePage(homeUrl, wc.getURL())) throw new Error('left the store');
        if (wc.isLoadingMainFrame() && !arrived) quiet = Date.now() + SETTLE_MS;
      }
      wc.off('dom-ready', onReady);
    },

    async search(start: SearchStart, card: string, timeoutMs: number, opts?: { settleMs: number }) {
      const deadline = Date.now() + timeoutMs;
      sent = false;
      await driver.start(start);
      if (!opts) return waitForCard(driver, card, deadline);
      // No cards are expected (the empty-results check): once the page has loaded, a short look for a
      // verification (or cards after all) is enough. A submitted field search starts its navigation first.
      await sleep(POLL_MS);
      while (Date.now() < deadline && !(await driver.loaded())) await sleep(POLL_MS);
      return waitForCard(driver, card, Math.min(deadline, Date.now() + opts.settleMs));
    },

    async highlight(mark) {
      // On another site there is nothing of ours to mark or to clear.
      await inWorld(pageScripts.highlight(mark)).catch(() => undefined);
    },

    async pick() {
      const token = ++pickToken;
      sent = false;
      // On another site there is nothing to point at: the pick starts once the user is back in the store.
      while (token === pickToken && !wc.isDestroyed() && !isStorePage(homeUrl, wc.getURL())) await sleep(POLL_MS);
      if (wc.isDestroyed()) return false;
      if (token !== pickToken) return 'superseded';
      await inWorld(pageScripts.pick);
      // A later pick or a stop takes over, and a replaced page loses the pick: 'superseded', which is no
      // missed click. Esc is one (false).
      while (token === pickToken && !wc.isDestroyed()) {
        await sleep(POLL_MS);
        if (token !== pickToken || wc.isDestroyed()) break;
        const state = await inWorld(pageScripts.pollPick).catch(() => 'none');
        if (state === 'picked') return true;
        if (state === 'cancelled') return false;
        if (state !== 'waiting') return 'superseded';
      }
      return wc.isDestroyed() ? false : 'superseded';
    },

    async stopPick() {
      pickToken++;
      await inWorld(pageScripts.stopPick).catch(() => undefined);
    },
  };
}
