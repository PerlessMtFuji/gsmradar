// The store page in the wizard window as the teach controller sees it (TeachPage), on an Electron WebContents.
// Everything that touches the page runs in a separate isolated world, so the store's own scripts cannot see or
// change our state; only the first look for a login page cannot wait for that world. What comes back (a selector, a
// pick result) is treated as untrusted data. No script looks at what is typed into the page, and the HTML we take is
// without it.
// The page scripts are self-contained functions turned into strings: they must not use anything from this module.
import { CHALLENGE_SELECTORS, type SearchStart } from '../core/adapter';
import type { PageDriver } from '../core/runner';
import { decideNavigation } from '../core/navPolicy';
import type { TeachPage } from '../core/teachController';
import { cleanPageUrl } from '../core/storeUrl';
import type { SearchPart } from '../core/teachFlow';
import { MAX_RECIPE_TEXT } from '../shared/recipe';
import { createPageDriver, sendSearchScript } from './electronDriver';
import { hostOf, type NavGuard } from './navGuard';

/** Our isolated world in the store page; any fixed number other than 0 (the page) and Electron's own 999. */
export const TEACH_WORLD = 1201;
const POLL_MS = 200;
/** How often to look whether the page has finished loading. */
const LOADING_POLL_MS = 50;
/** Pause between the first card appearing and reading the page, as in the runner. */
const SETTLE_MS = 600;
/** How long a page just opened may keep loading before the wizard goes on: a slow script may still send it elsewhere. */
const MOVE_LIMIT_MS = 4_000;
/** How long the first search may take, from the click to the page it leads to. */
const BEGIN_LIMIT_MS = 30_000;
/** How long one reading of the page may take, with the wait for the page to load. */
const READ_LIMIT_MS = 20_000;
/** What a search gets on top of its own time before it is given up. */
const SEARCH_GRACE_MS = 2_000;
/** The longest address of a login page that is looked at; return addresses in it can be long. */
const MAX_ADDRESS = 8_000;

/** State our scripts keep in the isolated world's `window`; gone when the page is replaced. */
interface TeachWorld {
  pick?: 'waiting' | 'picked' | 'cancelled' | 'stopped';
  pickStop?: () => void;
  markStop?: () => void;
}

// --- page scripts -----------------------------------------------------------------------------------------------

/**
 * What the element stamped by the pick is in the store's search: a selector of the field or of the button, or null.
 * The field is never a password or an account field, and neither is ever part of a form with a password: that is a login.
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
  const isLogin = (form: HTMLFormElement | null): boolean =>
    form !== null && [...form.elements].some((e) => e instanceof HTMLInputElement && e.type === 'password');
  /** The element as a field the program may type a phrase into, or null. */
  const searchField = (target: Element | null): HTMLInputElement | null => {
    if (!(target instanceof HTMLInputElement)) return null;
    if (target.type !== 'text' && target.type !== 'search') return null;
    if (isLogin(target.form)) return null;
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
  /** The form an element sends, or the one it stands in. */
  const formOf = (el: Element): HTMLFormElement | null =>
    (el instanceof HTMLButtonElement || el instanceof HTMLInputElement ? el.form : null) ?? el.closest('form');
  const pointed = picked && (part === 'field' ? fieldAt(picked) : buttonAt(picked));
  // Enter in a form counts as a click on its button, so a user logging in points at one without meaning to.
  const el = pointed && part === 'button' && isLogin(formOf(pointed)) ? null : pointed;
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

/**
 * The page as HTML, without our overlays and without what was typed or chosen in it: frameworks copy that into
 * attributes and text. Made on a copy in a document that shows nothing, so nothing on the page changes or reacts.
 */
function snapshotScript(): string {
  const copy = document.implementation.createHTMLDocument('').importNode(document.documentElement, true);
  // The page runs scripts, so its <noscript> is one text; in the copy that would come out escaped. It is put back as it
  // was once written out: a page may forbid scripts to turn text into elements (Trusted Types), and that binds ours too.
  const texts: string[] = [];
  for (const el of copy.querySelectorAll('noscript')) {
    if (!el.firstElementChild) el.textContent = `wc-noscript-${texts.push(el.textContent ?? '') - 1}`;
  }
  for (const el of copy.querySelectorAll('[data-wc-overlay]')) el.remove();
  for (const name of ['value', 'selected', 'checked']) for (const el of copy.querySelectorAll(`[${name}]`)) el.removeAttribute(name);
  for (const el of copy.querySelectorAll('textarea, [contenteditable]:not([contenteditable="false" i])')) el.textContent = '';
  return copy.outerHTML.replace(/>wc-noscript-(\d+)</g, (_, i) => `>${texts[Number(i)] ?? ''}<`);
}

/** How many password fields the page has, those inside <noscript> left out. */
function lookScript(): number {
  return document.querySelectorAll('input[type="password" i]:not(noscript *)').length;
}

/** The address of this page when it has a password field, otherwise null. */
function loginPageScript(): string | null {
  return document.querySelector('input[type="password" i]') ? location.href : null;
}

const call = (f: (...args: never[]) => unknown, ...args: string[]): string => `(${f.toString()})(${args.join(',')})`;

export const pageScripts = {
  pointed: (part: SearchPart): string => call(pointedScript, JSON.stringify(part)),
  highlight: (mark: unknown): string => call(highlightScript, JSON.stringify(mark ?? null)),
  pick: call(pickScript),
  stopPick: call(stopPickScript),
  pollPick: call(pollPickScript),
  snapshot: call(snapshotScript),
  look: call(lookScript),
  loginPage: call(loginPageScript),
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

type RunScript = <T>(script: () => Promise<T>) => Promise<T>;

/**
 * Lets the program's scripts run only in pages of the store: `run` is called when one is shown, otherwise the promise
 * rejects. Electron holds a script back while a page loads and then runs it in whatever has arrived, so the wait
 * happens here, before the address is checked. Waiting scripts run in the order they came.
 */
export function onlyInStore(wc: Electron.WebContents, homeUrl: string): RunScript {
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

/**
 * Does `work` with scripts run through `inStore`, and rejects after `ms`, calling `late` first. Whatever `work` still
 * does afterwards runs no script any more, so nothing of ours gets into a page that arrives later.
 */
async function limited<T>(ms: number, inStore: RunScript, work: (run: RunScript) => Promise<T>, late: () => void = () => undefined): Promise<T> {
  let over = false;
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      over = true;
      late();
      reject(new Error('the page took too long'));
    }, ms);
  });
  const run: RunScript = (script) =>
    inStore(() => {
      if (over) throw new Error('the page took too long');
      return script();
    });
  try {
    return await Promise.race([work(run), limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** The wizard's view of the store page in `wc`; `guard` keeps it in the store. */
export function createTeachPage(wc: Electron.WebContents, homeUrl: string, guard: NavGuard): TeachPage {
  const inStore = onlyInStore(wc, homeUrl);
  const driverIn = (run: RunScript): PageDriver =>
    createPageDriver(wc, () => {}, guard, (code, userGesture) => run(() => wc.executeJavaScript(code, userGesture)));
  const driver = driverIn(inStore);
  const inWorld = (code: string): Promise<unknown> => inStore(() => wc.executeJavaScriptInIsolatedWorld(TEACH_WORLD, [{ code }]));
  /** Where the store wanted to go instead, always over https. */
  const moved = (): { movedTo?: string } => {
    const host = guard.refusedHost();
    return host === null ? {} : { movedTo: `https://${host}/` };
  };

  // --- the login page ---
  let loginPage: string | null = null;
  /** Pages opened so far, and which of them `loginPage` is from. */
  let opened = 0;
  let loginPageFrom = 0;
  /** Runs the script in page number `from`. It gives the address itself, so that is the one of the page with the field. */
  const lookForLogin = async (from: number, run: () => Promise<unknown>): Promise<void> => {
    const url = await run();
    if (typeof url !== 'string' || url.length > MAX_ADDRESS || !isStorePage(homeUrl, url) || from < loginPageFrom) return;
    loginPage = url;
    loginPageFrom = from;
  };
  wc.on('dom-ready', () => {
    opened += 1;
    // At once: one slow picture keeps a page loading, and the user may log in before it has come. Electron holds scripts
    // for our own world back until then, so this one runs in the page's; all it gives is an address, checked here.
    const { mainFrame } = wc;
    if (isStorePage(homeUrl, mainFrame.url)) lookForLogin(opened, () => mainFrame.executeJavaScript(pageScripts.loginPage)).catch(() => undefined);
    // Again once a page has loaded, for a form drawn by a script; by then it may be a later page.
    inStore(() => lookForLogin(opened, () => wc.executeJavaScriptInIsolatedWorld(TEACH_WORLD, [{ code: pageScripts.loginPage }]))).catch(() => undefined);
  });

  // --- the first search ---
  /** The first search was sent, and what it led to has not been looked at yet. */
  let sent = false;
  const awaySinceSent = (): boolean => sent && guard.refusedHost() !== null;
  const send = async (start: SearchStart, run: RunScript): Promise<void> => {
    if (start.kind === 'form') {
      // The page as the user left it: opened again, it could have lost a field that only a click brings up.
      const there = await run(async () => {
        const here = guard.refusedHost() === null && cleanPageUrl(homeUrl, wc.getURL()) === start.url;
        return here && wc.executeJavaScript(sendSearchScript(start), true);
      });
      if (there === true) return;
    }
    await driverIn(run).start(start);
  };
  /** One script of ours in the page, with the address it ran at. */
  const read = async (code: string, may: () => boolean = () => true): Promise<{ answer: unknown; url: string }> => {
    let url = '';
    const answer = await limited(READ_LIMIT_MS, inStore, (run) =>
      run(() => {
        if (!may()) throw new Error('left the store');
        url = wc.getURL();
        return wc.executeJavaScriptInIsolatedWorld(TEACH_WORLD, [{ code }]);
      }),
    );
    return { answer, url };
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
      const from = Date.now();
      const mayMove = (): boolean => {
        const took = Date.now() - from;
        return took < SETTLE_MS || (took < MOVE_LIMIT_MS && !wc.isDestroyed() && wc.isLoadingMainFrame());
      };
      while (guard.refusedHost() === null && mayMove()) await sleep(LOADING_POLL_MS);
      if (wc.isDestroyed()) return { ok: false, title: '' };
      const title = wc.getTitle();
      // Without a <title> Chromium reports the address; that is no name. The address is where the store
      // ended up, after any redirect.
      return { ok: true, title: title === wc.getURL() || /^https?:\/\//i.test(title) ? '' : title, url: wc.getURL(), ...moved() };
    },

    async snapshot() {
      const { answer, url } = await read(pageScripts.snapshot, () => !awaySinceSent());
      if (typeof answer !== 'string') throw new Error('no page');
      return { html: answer, url };
    },

    async look() {
      const { answer, url } = await read(pageScripts.look);
      if (typeof answer !== 'number' || !Number.isInteger(answer) || answer < 0) throw new Error('no page');
      return { url, passwordFields: answer };
    },

    loginPage: () => loginPage,

    async pointed(part) {
      const { answer, url } = await read(pageScripts.pointed(part));
      if (typeof answer !== 'string' || answer === '' || answer.length > MAX_RECIPE_TEXT) return null;
      return { selector: answer, pageUrl: cleanPageUrl(homeUrl, url) };
    },

    async begin(start) {
      const deadline = Date.now() + BEGIN_LIMIT_MS;
      sent = true;
      // A page still on its way is stopped, or the next click on the page would wait for it.
      await limited(BEGIN_LIMIT_MS, inStore, (run) => send(start, run), () => {
        if (!wc.isDestroyed()) wc.stop();
      });
      // The search may open another page, now or after a moment, and that one may want to leave the store.
      let arrived = false;
      const onReady = (): void => void (arrived = true);
      if (!wc.isDestroyed()) wc.once('dom-ready', onReady);
      try {
        for (let quiet = Date.now() + SETTLE_MS; Date.now() < Math.min(quiet, deadline); ) {
          await sleep(LOADING_POLL_MS);
          if (wc.isDestroyed() || guard.refusedHost() !== null || !isStorePage(homeUrl, wc.getURL())) throw new Error('left the store');
          if (wc.isLoadingMainFrame() && !arrived) quiet = Date.now() + SETTLE_MS;
        }
      } finally {
        if (!wc.isDestroyed()) wc.off('dom-ready', onReady);
      }
    },

    async search(start: SearchStart, card: string, timeoutMs: number, opts?: { settleMs: number }) {
      const deadline = Date.now() + timeoutMs;
      sent = false;
      return limited(timeoutMs + SEARCH_GRACE_MS, inStore, async (run) => {
        const d = driverIn(run);
        await d.start(start);
        if (!opts) return waitForCard(d, card, deadline);
        // No cards are expected (the empty-results check): once the page has loaded, a short look for a
        // verification (or cards after all) is enough. A submitted field search starts its navigation first.
        await sleep(POLL_MS);
        while (Date.now() < deadline && !(await d.loaded())) await sleep(POLL_MS);
        return waitForCard(d, card, Math.min(deadline, Date.now() + opts.settleMs));
      });
    },

    async highlight(mark) {
      // On another site there is nothing of ours to mark or to clear.
      await inWorld(pageScripts.highlight(mark)).catch(() => undefined);
    },

    async pick(onAway) {
      const token = ++pickToken;
      sent = false;
      // On another site there is nothing to point at: the pick starts once the user is back in the store.
      let away: string | null = null;
      const tell = (host: string | null): void => {
        if (host !== away) onAway?.((away = host));
      };
      while (token === pickToken && !wc.isDestroyed() && !isStorePage(homeUrl, wc.getURL())) {
        tell(hostOf(wc.getURL()) || null);
        await sleep(POLL_MS);
      }
      tell(null);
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
