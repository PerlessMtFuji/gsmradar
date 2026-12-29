// The store page in the wizard window as the teach controller sees it (TeachPage), on an Electron WebContents.
// Everything that touches the page runs in a separate isolated world, so the store's own scripts cannot see or
// change our state; what comes back (an observed search, a pick result) is treated as untrusted data.
// The page scripts are self-contained functions turned into strings: they must not use anything from this module.
import { randomUUID } from 'node:crypto';
import { CHALLENGE_SELECTORS, type SearchStart } from '../core/adapter';
import type { PageDriver } from '../core/runner';
import { decideNavigation } from '../core/navPolicy';
import type { TeachPage } from '../core/teachController';
import { cleanPageUrl, siteRoot } from '../core/storeUrl';
import type { SearchObservation } from '../core/teachChecks';
import { MAX_RECIPE_TEXT } from '../shared/recipe';
import { createPageDriver } from './electronDriver';
import type { NavGuard } from './navGuard';

/** Our isolated world in the store page; any fixed number other than 0 (the page) and Electron's own 999. */
export const TEACH_WORLD = 1201;
const POLL_MS = 200;
/** How often to look whether the page has finished loading. */
const LOADING_POLL_MS = 50;
/** Pause between the first card appearing and reading the page, as in the runner. */
const SETTLE_MS = 600;
const MAX_QUERY = 200;
/** Longer start pages are not even looked at; shorter ones are cut down to what a saved store may hold. */
const MAX_RAW_PAGE_URL = 4000;
const MAX_SELECTOR = MAX_RECIPE_TEXT;

type Observation = Omit<SearchObservation, 'resultUrl'>;

/** State our scripts keep in the isolated world's `window`; gone when the page is replaced. */
interface TeachWorld {
  watchStop?: () => void;
  observed?: Observation;
  observedAt?: number;
  pick?: 'waiting' | 'picked' | 'cancelled' | 'stopped';
  pickStop?: () => void;
  markStop?: () => void;
}

// --- page scripts -----------------------------------------------------------------------------------------------

/**
 * Step 3: notices how the user searches. Reads a value only from the one text field the search was submitted
 * from, at that moment; never from password fields, fields of a form that has a password field, or account fields.
 * `nonce` set: every observation is also logged with it, so the main process gets it even if the page navigates
 * away at once.
 */
function watchScript(nonce: string | null): void {
  const w = window as unknown as { __wcTeach?: TeachWorld };
  const t = (w.__wcTeach ??= {});
  if (t.watchStop) return;
  let last: HTMLInputElement | null = null;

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
  /** The element as a search field we may read, or null. */
  const searchField = (target: EventTarget | null): HTMLInputElement | null => {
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
  const record = (field: HTMLInputElement, submit: Element | null): void => {
    const query = field.value.trim();
    if (!query) return;
    const observed: Observation = {
      query: query.slice(0, 200),
      pageUrl: location.href,
      inputSelector: selectorOf(field),
      ...(submit ? { submitSelector: selectorOf(submit) } : {}),
    };
    t.observed = observed;
    t.observedAt = Date.now();
    // Only the search phrase (and where it was typed) crosses this channel; the program keeps the phrase in
    // memory to find it in the result address and never saves it. The nonce is random per watch and lives only
    // in this isolated world, which the page's scripts cannot see, so the page cannot forge such a message.
    if (nonce) console.debug(nonce + JSON.stringify(observed));
  };
  /** Whether the click on `b` plausibly submits the search typed into `field`. */
  const near = (field: HTMLInputElement, b: Element): boolean => {
    if (field.form) return field.form.contains(b) || (b as HTMLButtonElement).form === field.form;
    let box: Element | null = field;
    for (let i = 0; i < 4 && box; i++) box = box.parentElement;
    return !!box && box.contains(b);
  };

  const onInput = (e: Event): void => {
    const f = searchField(e.target);
    if (f) last = f;
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Enter') return;
    const f = searchField(e.target);
    if (f) record(f, null);
  };
  const onClick = (e: MouseEvent): void => {
    if (!last || !last.isConnected || !(e.target instanceof Element) || e.target === last) return;
    const b = e.target.closest('button, input[type=submit], input[type=image], [role=button], a');
    if (b && near(last, b) && searchField(last)) record(last, b);
  };
  const onSubmit = (e: Event): void => {
    const field = last;
    if (!field || !searchField(field) || field.form !== e.target) return;
    // The Enter or the click that caused this submit was recorded already.
    if (t.observedAt && Date.now() - t.observedAt < 1000) return;
    const submitter = (e as SubmitEvent).submitter ?? null;
    record(field, submitter);
  };
  window.addEventListener('input', onInput, true);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('submit', onSubmit, true);
  t.watchStop = () => {
    window.removeEventListener('input', onInput, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('submit', onSubmit, true);
    t.watchStop = undefined;
  };
}

function stopWatchScript(): Observation | null {
  const t = (window as unknown as { __wcTeach?: TeachWorld }).__wcTeach;
  if (!t) return null;
  t.watchStop?.();
  const observed = t.observed ?? null;
  t.observed = undefined;
  t.observedAt = undefined;
  return observed;
}

function peekWatchScript(): Observation | null {
  return (window as unknown as { __wcTeach?: TeachWorld }).__wcTeach?.observed ?? null;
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
  /** Reads the nonce from `window.__wcTeachNonce` in the same world, when set. */
  watch: call(watchScript, `typeof __wcTeachNonce === 'string' ? __wcTeachNonce : null`),
  stopWatch: call(stopWatchScript),
  peekWatch: call(peekWatchScript),
  highlight: (mark: unknown): string => call(highlightScript, JSON.stringify(mark ?? null)),
  pick: call(pickScript),
  stopPick: call(stopPickScript),
  pollPick: call(pollPickScript),
  snapshot: call(snapshotScript),
};

// --- main process side ------------------------------------------------------------------------------------------

/** An observation from the page, kept only when it has the expected shape and sizes. */
export function cleanObservation(raw: unknown): Observation | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { query, pageUrl: rawPageUrl, inputSelector, submitSelector } = raw as Record<string, unknown>;
  if (typeof query !== 'string' || query.trim() === '' || query.length > MAX_QUERY) return null;
  if (typeof rawPageUrl !== 'string' || rawPageUrl.length > MAX_RAW_PAGE_URL) return null;
  // Tracking and return addresses make start pages long; a saved store holds the page itself.
  const root = siteRoot(rawPageUrl);
  if (root === null) return null;
  const pageUrl = cleanPageUrl(root, rawPageUrl);
  if (typeof inputSelector !== 'string' || inputSelector === '' || inputSelector.length > MAX_SELECTOR) return null;
  if (submitSelector !== undefined && (typeof submitSelector !== 'string' || submitSelector.length > MAX_SELECTOR)) return null;
  return { query, pageUrl, inputSelector, ...(submitSelector ? { submitSelector } : {}) };
}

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

  // --- step 3: watching the search ---
  let watching: { nonce: string; observed: Observation | null; timer: ReturnType<typeof setInterval> } | null = null;
  const take = (raw: unknown): void => {
    const o = cleanObservation(raw);
    if (watching && o) watching.observed = o;
  };
  const onConsole = (details: Electron.Event<Electron.WebContentsConsoleMessageEventParams>): void => {
    const message = details.message;
    if (!watching || typeof message !== 'string' || !message.startsWith(watching.nonce)) return;
    try {
      take(JSON.parse(message.slice(watching.nonce.length)));
    } catch {
      // Not ours after all.
    }
  };
  const install = async (): Promise<void> => {
    if (!watching || wc.isDestroyed()) return;
    await inWorld(`window.__wcTeachNonce = ${JSON.stringify(watching.nonce)};\n${pageScripts.watch}`).catch(() => undefined);
  };
  // Each new document starts without our listeners: put them back while watching.
  const onDomReady = (): void => void install();
  const endWatch = (): void => {
    if (!watching) return;
    clearInterval(watching.timer);
    watching = null;
    if (wc.isDestroyed()) return;
    wc.off('console-message', onConsole);
    wc.off('dom-ready', onDomReady);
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
        url = wc.getURL();
        return wc.executeJavaScriptInIsolatedWorld(TEACH_WORLD, [{ code: pageScripts.snapshot }]);
      });
      if (typeof html !== 'string') throw new Error('no page');
      return { html, url };
    },

    async watchSearch() {
      endWatch();
      let peeking = false; // a loading page answers late: do not pile up requests
      const timer = setInterval(() => {
        if (wc.isDestroyed()) return endWatch();
        if (peeking) return;
        peeking = true;
        inWorld(pageScripts.peekWatch)
          .then(take, () => undefined)
          .finally(() => (peeking = false));
      }, POLL_MS);
      watching = { nonce: `wc-teach-${randomUUID()}:`, observed: null, timer };
      wc.on('console-message', onConsole);
      wc.on('dom-ready', onDomReady);
      await install();
    },

    async stopWatch() {
      const kept = watching?.observed ?? null;
      endWatch();
      if (wc.isDestroyed()) return kept;
      // What the current page saw is the latest; otherwise the last one seen before the page changed.
      const last = cleanObservation(await inWorld(pageScripts.stopWatch).catch(() => null));
      return last ?? kept;
    },

    async search(start: SearchStart, card: string, timeoutMs: number, opts?: { settleMs: number }) {
      const deadline = Date.now() + timeoutMs;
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
