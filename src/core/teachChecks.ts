// Pure checks the store-teaching wizard runs before saving a store: turning an observed search into a recipe
// search, judging a reading run, and finding the "no results" and "logged in" markers by comparing saved pages.
// Form field values are never read here: only element text, href, class and id.
import type { RecipeSearch } from '../shared/recipe';
import { normalize } from '../shared/text';
import type { CardRun } from './recipeAdapter';
import { absoluteSelector, isStableClass } from './selectors';
import { cleanPageUrl, cleanTemplate, MAX_ADDRESS, siteRoot } from './storeUrl';

export const NONSENSE_QUERY = 'qzxv7jwk3';

export interface SearchObservation {
  query: string;
  pageUrl: string;
  resultUrl: string;
  inputSelector: string;
  submitSelector?: string;
}

export type RunProblem = 'too-few' | 'not-cards' | 'few-prices';

const MIN_CARD_SHARE = 0.9;
const MIN_PRICE_RATE = 0.8;

// ---------------------------------------------------------------------------------------------------------------
// Search

/** One decoded character of an address and the raw span it came from. */
interface Unit { ch: string; start: number; end: number }

const UTF8_LENGTH = (lead: number): number => (lead < 0x80 ? 1 : lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 0);
const PCT = /^%[0-9A-Fa-f]{2}/;

/** Splits an address into decoded characters: `+` and `%20` are spaces, UTF-8 percent sequences one letter. */
function decodeUnits(raw: string): Unit[] {
  const units: Unit[] = [];
  let i = 0;
  while (i < raw.length) {
    if (PCT.test(raw.slice(i, i + 3))) {
      const n = UTF8_LENGTH(parseInt(raw.slice(i + 1, i + 3), 16));
      const span = raw.slice(i, i + 3 * n);
      if (n > 0 && new RegExp(`^(?:%[0-9A-Fa-f]{2}){${n}}$`).test(span)) {
        try {
          units.push({ ch: decodeURIComponent(span), start: i, end: i + 3 * n });
          i += 3 * n;
          continue;
        } catch {
          // Not valid UTF-8: keep the '%' as a plain character.
        }
      }
    }
    const cp = raw.codePointAt(i)!;
    const ch = String.fromCodePoint(cp);
    units.push({ ch: ch === '+' ? ' ' : ch, start: i, end: i + ch.length });
    i += ch.length;
  }
  return units;
}

/** What follows the host of an address. A store may be named after what it sells, so its host never counts as a phrase. */
const afterHost = (url: string): string => url.replace(/^https?:\/\/[^/?#]*/i, '');

const BEFORE_VALUE = new Set(['/', '=', '?', '&']);
const AFTER_VALUE = new Set(['/', '&', '#', '?', ';', '.']);

/** "Type into the field": how the wizard tries the first search, and how a store without a safe address is saved. */
export function formSearch(o: Omit<SearchObservation, 'query' | 'resultUrl'>): Extract<RecipeSearch, { kind: 'form' }> {
  return {
    kind: 'form',
    url: cleanPageUrl(siteRoot(o.pageUrl) ?? '', o.pageUrl),
    inputSelector: o.inputSelector,
    ...(o.submitSelector ? { submitSelector: o.submitSelector } : {}),
  };
}

/**
 * The address with `{query}` in place of the typed query, when the query sits in the result address exactly once
 * as a whole value on the same https host and the rest of the address may be saved; otherwise "type into the
 * field". Either fits a saved store.
 */
export function searchFromObservation(o: SearchObservation): RecipeSearch {
  const query = [...o.query.trim()].map((c) => c.toLowerCase());
  if (query.length < 2 || o.resultUrl.length > MAX_ADDRESS) return formSearch(o);
  let result: URL;
  let page: URL;
  try {
    result = new URL(o.resultUrl);
    page = new URL(o.pageUrl);
  } catch {
    return formSearch(o);
  }
  if (result.protocol !== 'https:' || result.host !== page.host) return formSearch(o);

  const raw = o.resultUrl;
  const units = decodeUnits(raw);
  const from = raw.length - afterHost(raw).length;
  const hits: Array<{ start: number; end: number }> = [];
  for (let k = 0; k + query.length <= units.length; k++) {
    if (units[k]!.start >= from && query.every((c, j) => units[k + j]!.ch.toLowerCase() === c)) {
      hits.push({ start: units[k]!.start, end: units[k + query.length - 1]!.end });
    }
  }
  const hit = hits[0];
  if (hits.length !== 1 || !hit) return formSearch(o);
  const before = raw.charAt(hit.start - 1);
  const after = raw.charAt(hit.end);
  if (!BEFORE_VALUE.has(before) || (after !== '' && !AFTER_VALUE.has(after))) return formSearch(o);
  const template = cleanTemplate(`https://${page.host}/`, `${raw.slice(0, hit.start)}{query}${raw.slice(hit.end)}`);
  return template ? { kind: 'url', template } : formSearch(o);
}

/** Words of letters and digits: stores put a phrase in an address with any signs between them, or without them. */
const wordsOf = (s: string): string[] =>
  s.toLowerCase().replaceAll('ł', 'l').normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? [];

/** From this many letters and digits on, a phrase is also found inside longer words. */
const LONG_PHRASE = 4;

/** Whether some words of the text in a row, written together, are exactly `phrase`. */
function inWholeWords(words: string[], phrase: string): boolean {
  return words.some((_, first) => {
    let run = '';
    for (let i = first; i < words.length && run.length < phrase.length; i++) run += words[i]!;
    return run === phrase;
  });
}

/**
 * Whether the path or the parameters of an address hold the phrase searched for, also inside an address they carry
 * (`back=%2Fszukaj%3Fq%3D...`). The host does not count. A short phrase counts only as whole words: `sz` is no part of
 * `szukaj`.
 */
export function holdsPhrase(url: string, phrase: string): boolean {
  const letters = wordsOf(phrase).join('');
  if (letters === '') return false;
  let text = afterHost(url);
  for (let depth = 0; depth < 3; depth++) {
    text = decodeUnits(text).map((u) => u.ch).join('');
    const words = wordsOf(text);
    if (inWholeWords(words, letters)) return true;
    if (letters.length < LONG_PHRASE) continue;
    const plain = normalize(phrase);
    if (words.join('').includes(letters) || (plain !== '' && normalize(text).includes(plain))) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading run

/** Share (0..1) of read cards that have an amount; 0 when there are no cards. */
export function priceRate(run: CardRun): number {
  if (run.products.length === 0) return 0;
  return run.products.filter((p) => p.price.amount !== null).length / run.products.length;
}

/** The first problem with a reading run, in the order too-few, not-cards, few-prices; null when it passes. */
export function checkRun(run: CardRun, minCards: number): RunProblem | null {
  const cards = run.products.length;
  if (cards < minCards) return 'too-few';
  if (run.matched > 0 && cards / run.matched < MIN_CARD_SHARE) return 'not-cards';
  if (priceRate(run) < MIN_PRICE_RATE) return 'few-prices';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Markers found by comparing pages

const SKIPPED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG']);
/** Plain identifiers only, so a selector needs no escaping. */
const IDENT = /^[A-Za-z_][\w-]*$/;

/** Ids that UI libraries generate per render (React useId `_r_1d_`, Radix, Headless UI, MUI, Ember...). */
const GENERATED_ID = /(^|[-_])_?r_[0-9a-z]+_|^(radix|headlessui|mui|chakra|rc|ember|ext-gen|react|downshift|aria)[-_]/i;

function stableId(el: Element): string | null {
  const id = el.id;
  if (!id || !IDENT.test(id) || /\d{4,}/.test(id) || /^(data-)?wc-/.test(id) || GENERATED_ID.test(id)) return null;
  return isStableClass(id) ? id : null;
}

function stableClasses(el: Element): string[] {
  return Array.from(el.classList).filter((c) => IDENT.test(c) && isStableClass(c));
}

function hits(doc: Document, sel: string): boolean {
  try {
    return doc.querySelector(sel) !== null;
  } catch {
    return false;
  }
}

/** A selector that hits in every `present` document and in none of the `absent` ones. */
function separates(sel: string, present: Document[], absent: Document[]): boolean {
  return present.every((d) => hits(d, sel)) && !absent.some((d) => hits(d, sel));
}

/** Selectors for one element, most robust first; all usable with `document.querySelector`. */
function selectorsFor(el: Element): string[] {
  const out: string[] = [];
  const id = stableId(el);
  if (id) out.push(`#${id}`);
  const tag = el.tagName.toLowerCase();
  const cls = stableClasses(el);
  if (cls.length) out.push(tag + cls.map((c) => `.${c}`).join(''));
  for (const c of cls) out.push(`.${c}`);
  // An element with nothing of its own to name it: anchor it to a nameable parent.
  const parent = el.parentElement;
  if (!id && cls.length === 0 && parent && parent !== el.ownerDocument.body) {
    const pid = stableId(parent);
    const pcls = stableClasses(parent);
    const anchors = [pid ? `#${pid}` : '', pcls.length ? parent.tagName.toLowerCase() + pcls.map((c) => `.${c}`).join('') : '']
      .concat(pcls.map((c) => `.${c}`))
      .filter(Boolean);
    const leaves = el.hasAttribute('class') ? [tag] : [`${tag}:not([class])`, tag];
    for (const a of anchors) for (const l of leaves) out.push(`${a} > ${l}`);
  }
  const abs = absoluteSelector(el);
  if (!abs.includes(':scope')) out.push(abs);
  return [...new Set(out)];
}

function isHidden(el: Element): boolean {
  return el.hasAttribute('hidden') || /display\s*:\s*none/i.test(el.getAttribute('style') ?? '');
}

/** Elements of the body worth looking at: not inside scripts, styles or hidden subtrees. */
function visibleElements(doc: Document): Element[] {
  const out: Element[] = [];
  const walk = (el: Element): void => {
    for (const child of Array.from(el.children)) {
      if (SKIPPED.has(child.tagName.toUpperCase()) || isHidden(child)) continue;
      out.push(child);
      walk(child);
    }
  };
  if (doc.body) walk(doc.body);
  return out;
}

/** Normalized text of every visible element, built bottom-up once (scripts and hidden parts left out). */
function visibleTexts(doc: Document): Map<Element, string> {
  const texts = new Map<Element, string>();
  const textOf = (el: Element): string => {
    let s = '';
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === 3) s += ' ' + (node.nodeValue ?? '');
      else if (node.nodeType === 1) {
        const child = node as Element;
        if (SKIPPED.has(child.tagName.toUpperCase()) || isHidden(child)) continue;
        s += ' ' + textOf(child);
      }
    }
    texts.set(el, s);
    return s;
  };
  if (doc.body) textOf(doc.body);
  for (const [el, s] of texts) texts.set(el, normalize(s));
  return texts;
}

// "nie znalez" covers „Nie znaleziono” and „Nie znaleźliśmy wyników” alike.
const EMPTY_PHRASES = ['brak wynikow', 'nie znalez', 'no results', 'nothing found', 'brak produktow'];
const ANCESTOR_LEVELS = 3;

/** Stems of id/class names that themselves say "no results" (compared lowercase, without `-` and `_`). */
const EMPTY_NAME_STEMS = ['empty', 'noresult', 'noproduct', 'notfound', 'nothingfound', 'brakwynik', 'brakproduk', 'nieznalez'];
/** Class names that only style (Bootstrap / Tailwind-like utilities) and say nothing about the content. */
const UTILITY_CLASS =
  /^(?:-?(?:[mp][trblxyse]?|gap|space-[xy]|w|h|min-w|min-h|max-w|max-h|top|left|right|bottom|inset|z|order|col|row|offset|g[xy]?)-|text-|font-|bg-|border|rounded|shadow|d-|flex|grid|items-|justify-|align-|self-|place-|leading-|tracking-|line-clamp|overflow|opacity-|fw-|fs-|lh-|float-|position-|sr-only|(?:visible|invisible|hidden|block|inline|inline-block|relative|absolute|fixed|sticky|static|container|clearfix|truncate|uppercase|lowercase|capitalize|italic|underline|col|row|small|lead|h[1-6])$)/i;

const meaningfulName = (name: string): boolean => {
  const n = name.toLowerCase().replace(/[-_]/g, '');
  return EMPTY_NAME_STEMS.some((s) => n.includes(s));
};

/**
 * How much an empty-page selector is worth: 0 a name that says "no results", 1 some non-utility name,
 * 2 utility classes only; null for positional or name-less paths, which are never returned.
 */
function emptyRank(sel: string): number | null {
  if (sel.includes(':nth-')) return null;
  const names = [...sel.matchAll(/[#.]([\w-]+)/g)].map((m) => m[1]!);
  if (names.length === 0) return null;
  if (names.some(meaningfulName)) return 0;
  if (names.some((n) => sel.includes(`#${n}`) || !UTILITY_CLASS.test(n))) return 1;
  return 2;
}

/** Znak „nic nie znaleziono”: jest w `emptyDoc`, nie ma go w żadnym z `resultDocs`. */
export function findEmptySelector(emptyDoc: Document, resultDocs: Document[]): string | null {
  const ok = (sel: string): boolean => separates(sel, [emptyDoc], resultDocs);

  // 1. The smallest elements carrying a "no results" phrase, shortest text first; then their near ancestors.
  //    The best-ranked separating selector wins; the first one found among equals.
  const texts = visibleTexts(emptyDoc);
  const hasPhrase = (el: Element): boolean => {
    const t = texts.get(el);
    return t !== undefined && EMPTY_PHRASES.some((p) => t.includes(p));
  };
  const smallest = visibleElements(emptyDoc)
    .filter((el) => hasPhrase(el) && !Array.from(el.children).some(hasPhrase))
    .sort((a, b) => texts.get(a)!.length - texts.get(b)!.length);
  let best: { sel: string; rank: number } | null = null;
  for (const el of smallest) {
    let cur: Element | null = el;
    for (let level = 0; cur && cur !== emptyDoc.body && level <= ANCESTOR_LEVELS; level++, cur = cur.parentElement) {
      for (const sel of selectorsFor(cur)) {
        const rank = emptyRank(sel);
        if (rank === null || (best && best.rank <= rank) || !ok(sel)) continue;
        if (rank === 0) return sel;
        best = { sel, rank };
      }
    }
  }
  if (best && best.rank <= 1) return best.sel;

  // 2. An element whose own class or id says "no results" and that only the empty page has.
  //    Anything else unique to the empty page (widgets, banners, wrappers) is no sure sign.
  for (const el of visibleElements(emptyDoc)) {
    const id = stableId(el);
    const names = [...stableClasses(el).map((c) => `.${c}`), ...(id ? [`#${id}`] : [])];
    for (const sel of names) if (meaningfulName(sel.slice(1)) && ok(sel)) return sel;
  }
  return best?.sel ?? null;
}

const HREF_WORDS = ['logout', 'wyloguj', 'sign-out', 'signout', 'log-out', 'account/', 'konto'];
const TEXT_WORDS = ['logout', 'wyloguj', 'sign out', 'log out', 'konto'];
const LOGGED_CLASS = /logged/i;
const NOT_LOGGED_CLASS = /logged-?out|not-?logged|unlogged|guest/i;

/** Selectors for the login-marker candidates of one logged-in page, most robust first. */
function loggedInCandidates(doc: Document): string[] {
  const byHref: string[] = [];
  const byClass: string[] = [];
  const byElement: string[] = [];
  for (const el of Array.from(doc.querySelectorAll('a, button'))) {
    if (el.closest('script, style, noscript, template')) continue;
    const href = el.tagName === 'A' ? el.getAttribute('href') ?? '' : '';
    const hrefWords = HREF_WORDS.filter((w) => href.toLowerCase().includes(w));
    const text = normalize(el.textContent ?? '');
    const textHit = TEXT_WORDS.some((w) => ` ${text} `.includes(` ${w} `));
    if (!hrefWords.length && !textHit) continue;
    for (const w of hrefWords) if (href.includes(w)) byHref.push(`a[href*="${w}"]`);
    byElement.push(...selectorsFor(el));
  }
  for (const el of Array.from(doc.querySelectorAll('[class]'))) {
    for (const c of stableClasses(el)) {
      if (LOGGED_CLASS.test(c) && !NOT_LOGGED_CLASS.test(c)) byClass.push(`.${c}`, `${el.tagName.toLowerCase()}.${c}`);
    }
  }
  return [...byHref, ...byClass, ...byElement];
}

/** Znak zalogowania: jest w każdym z `loggedDocs`, nie ma go w `guestDoc`. */
export function findLoggedInSelector(loggedDocs: Document[], guestDoc: Document): string | null {
  if (loggedDocs.length === 0) return null;
  const seen = new Set<string>();
  for (const doc of loggedDocs) {
    for (const sel of loggedInCandidates(doc)) {
      if (seen.has(sel)) continue;
      seen.add(sel);
      if (separates(sel, loggedDocs, [guestDoc])) return sel;
    }
  }
  return null;
}
