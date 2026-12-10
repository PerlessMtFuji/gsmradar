// Guesses product cards and their fields on a store's results page, for the store-teaching wizard.
// Pure DOM code over a jsdom snapshot. Nothing here may recognise a particular store: only page structure,
// store links, text that reads as a price or as availability, and the words of the query.
import { imageFromBackground, imageFromImg } from '../adapters/image';
import { labelledVat, parsePrice } from '../shared/price';
import type { AvailabilityRead, FieldRead, ImageRead } from '../shared/recipe';
import { stockFromText } from '../shared/stock';
import { tokenize } from '../shared/text';
import { isStoreUrl } from './diagnostics';
import { readCards } from './recipeAdapter';
import { groupSelector, isStableClass, relativeSelector } from './selectors';

export interface PriceCandidate { read: FieldRead; vat: 'netto' | 'brutto' | null }
export interface CardGuess {
  card: string;
  fields: { title: FieldRead; url: FieldRead; availability?: AvailabilityRead; image?: ImageRead };
  /** In proposal order; may be empty. */
  prices: PriceCandidate[];
}
export interface GuessOptions { minCards?: number; preferVat: 'netto' | 'brutto' }

const MIN_SHARE = 0.9; // a field selector must hit this share of cards; at most 10% of matches may be non-cards
const MIN_AMOUNT_SHARE = 0.5; // a price selector must read an amount on at least this share of cards
const DEFAULT_MIN_CARDS = 3;
const MAX_GUESSES = 5;
const WORTH_SHARE = 0.1; // groups scoring below this share of the best one are not proposed
const SHORT_TEXT = 200; // longer element texts are not kept (nothing we look for is that long)
const PRICE_TEXT_MAX = 60;
const STOCK_TEXT_MAX = 40;
const HIDDEN_DISCOUNT = 0.9; // a group the page hides entirely keeps a tenth of its score
const LABEL_TEXT_MAX = 20; // a VAT label standing on its own ("brutto", "Ex. VAT")
const PRICE_HINT = /zł|pln|€|eur|\$|usd|£|gbp|\d[.,]\d{2}(?!\d)/i;
const STATE_CLASS = /^(first|last|odd|even|alt|active|selected|current|hover|focus|open|is-.+|has-.+)$/i;
const SILENT = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/;
const ASIDE = 'nav, aside, header, footer, [role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"]';
const STRUCK = 'del, s, strike, [style*="line-through"]';
const PRICE_DEFAULTS = { currency: 'PLN', vatMode: 'nieznane' } as const;

const clean = (s: string | null | undefined): string => (s ?? '').replace(/\s+/g, ' ').trim();
const share = (n: number, of: number): number => (of === 0 ? 0 : n / of);
const count = <T>(xs: T[], f: (x: T) => boolean): number => xs.reduce((n, x) => n + (f(x) ? 1 : 0), 0);

function pick(card: Element, selector: string): Element | null {
  if (selector === '') return card;
  try {
    return card.querySelector(selector);
  } catch {
    return null;
  }
}

function within(card: Element): Element[] {
  return [card, ...Array.from(card.querySelectorAll('*'))];
}

// ---------------------------------------------------------------------------------------------------------
// One pass over the page

interface Page {
  pageUrl: string;
  /** Collapsed text of each element as `textContent` gives it; null when longer than SHORT_TEXT. */
  text: Map<Element, string | null>;
  /** Text length (non-blank characters, scripts and styles left out), for finding the main content block. */
  textLen: Map<Element, number>;
  /** Elements whose own text reads as exactly one price. */
  priceLike: Set<Element>;
  /** Elements holding a price-like element, themselves included. */
  holdsPrice: Set<Element>;
  /** Store address of each link leading to a store page other than this one. */
  links: Map<Element, string>;
  /** Elements holding a store link, themselves included. */
  holdsLink: Set<Element>;
  /** Same tag under the same chain of ancestors (tag + lasting classes) = same group key. */
  groups: Map<string, Element[]>;
  /** Elements the page itself hides (`hidden`, inline `display: none` / `visibility: hidden`), with their contents. */
  hidden: Set<Element>;
}

const HIDING_STYLE = /(^|;)\s*(display\s*:\s*none|visibility\s*:\s*hidden)\s*(!important\s*)?(;|$)/i;

/** Document order: a parent is decided before its children. */
function hiddenElements(all: Element[]): Set<Element> {
  const hidden = new Set<Element>();
  for (const el of all) {
    if ((el.parentElement && hidden.has(el.parentElement)) || el.hasAttribute('hidden') || HIDING_STYLE.test(el.getAttribute('style') ?? '')) {
      hidden.add(el);
    }
  }
  return hidden;
}

const textOf = (page: Page, el: Element): string => {
  const t = page.text.get(el);
  return t === null ? clean(el.textContent) : clean(t);
};

function isPriceText(t: string): boolean {
  return t.length > 0 && t.length <= PRICE_TEXT_MAX && PRICE_HINT.test(t) && parsePrice(t, PRICE_DEFAULTS).amount !== null;
}

/** Classes that say what an element is: stable, without digits, not a passing state such as `first` or `active`. */
function keySegment(el: Element): string {
  const cls = Array.from(el.classList).filter((c) => isStableClass(c) && !/\d/.test(c) && !STATE_CLASS.test(c));
  return [el.tagName.toLowerCase(), ...cls.sort()].join('.');
}

function structure(all: Element[]): { groups: Map<string, Element[]>; keyOf: Map<Element, string> } {
  const pathId = new Map<Element, number>();
  const ids = new Map<string, number>();
  const groups = new Map<string, Element[]>();
  const keyOf = new Map<Element, string>();
  for (const el of all) {
    // Document order: parents come first.
    const parent = el.parentElement ? (pathId.get(el.parentElement) ?? -1) : -1;
    const key = `${parent}>${el.tagName}`;
    keyOf.set(el, key);
    const g = groups.get(key);
    if (g) g.push(el);
    else groups.set(key, [el]);
    const path = `${parent}>${keySegment(el)}`;
    if (!ids.has(path)) ids.set(path, ids.size);
    pathId.set(el, ids.get(path)!);
  }
  return { groups, keyOf };
}

function storeLinks(doc: Document, pageUrl: string): Map<Element, string> {
  const self = pageUrl.split('#')[0];
  const links = new Map<Element, string>();
  for (const a of Array.from(doc.querySelectorAll('a[href]'))) {
    let url: string;
    try {
      url = new URL(a.getAttribute('href') ?? '', pageUrl).href;
    } catch {
      continue;
    }
    if (isStoreUrl(pageUrl, url) && url.split('#')[0] !== self) links.set(a, url);
  }
  return links;
}

function readPage(doc: Document, pageUrl: string): Page {
  const all = Array.from(doc.querySelectorAll('*'));
  const text = new Map<Element, string | null>();
  const textLen = new Map<Element, number>();
  const priceLike = new Set<Element>();
  const holdsPrice = new Set<Element>();
  for (let i = all.length - 1; i >= 0; i--) {
    // Reverse document order: children are done before their parent.
    const el = all[i]!;
    const silent = SILENT.test(el.tagName);
    let t: string | null = '';
    let len = 0;
    let holds = false;
    for (const node of Array.from(el.childNodes)) {
      if (node.nodeType === node.TEXT_NODE || node.nodeType === node.CDATA_SECTION_NODE) {
        const data = node.nodeValue ?? '';
        if (t !== null) t += data;
        if (!silent) len += data.replace(/\s+/g, '').length;
      } else if (node.nodeType === node.ELEMENT_NODE) {
        const child = node as Element;
        const ct = text.get(child);
        t = t === null || ct === null || ct === undefined ? null : t + ct;
        len += textLen.get(child) ?? 0;
        holds ||= holdsPrice.has(child);
      }
    }
    t = t === null ? null : t.replace(/\s+/g, ' ');
    if (t !== null && t.length > SHORT_TEXT) t = null;
    text.set(el, t);
    textLen.set(el, silent ? 0 : len);
    if (t !== null && isPriceText(t.trim())) priceLike.add(el);
    if (holds || priceLike.has(el)) holdsPrice.add(el);
  }
  const links = storeLinks(doc, pageUrl);
  const holdsLink = new Set<Element>();
  for (const a of links.keys()) {
    for (let e: Element | null = a; e && !holdsLink.has(e); e = e.parentElement) holdsLink.add(e);
  }
  return { pageUrl, text, textLen, priceLike, holdsPrice, links, holdsLink, groups: structure(all).groups, hidden: hiddenElements(all) };
}

/** `<main>`, or else the block holding most of the page's text (descending while one child holds ≥ 60%). */
function contentRoot(doc: Document, page: Page): Element | null {
  const main = doc.querySelector('main, [role="main"]');
  if (main) return main;
  const body: Element | null = doc.body;
  if (!body) return null;
  const len = (e: Element) => page.textLen.get(e) ?? 0;
  let cur = body;
  for (;;) {
    const children = Array.from(cur.children);
    const best = children.reduce<Element | null>((b, c) => (!b || len(c) > len(b) ? c : b), null);
    if (!best || len(best) < 0.6 * len(cur)) return cur === body ? null : cur;
    cur = best;
  }
}

// ---------------------------------------------------------------------------------------------------------
// Candidate groups of cards

interface Group {
  members: Element[];
  /** Members with a store link that has text. */
  cards: Element[];
  /** Address of each card's main link. */
  targets: Map<Element, string>;
  /** Most cards are bare text links (no price, no picture, at most one child element). */
  bare: boolean;
  priceRate: number;
  score: number;
}

/** Share of the query's words found in `text`, compared without case and diacritics. */
function coverage(text: string, words: string[]): number {
  if (words.length === 0) return 0;
  const have = new Set(tokenize(text));
  return share(count(words, (w) => have.has(w)), words.length);
}

/** The member's store link with the longest text: that text and its address; null when it has none. */
function mainLink(page: Page, member: Element): { text: string; url: string } | null {
  let best: { text: string; url: string } | null = null;
  for (const a of [member, ...Array.from(member.querySelectorAll('a[href]'))]) {
    const url = page.links.get(a);
    if (url === undefined) continue;
    const text = textOf(page, a);
    if (text && (best === null || text.length > best.text.length)) best = { text, url };
  }
  return best;
}

/** A link and nothing more, as a card's name or "details" link is; a whole-card link holds more. */
function isBareLink(page: Page, el: Element): boolean {
  return page.links.has(el) && !page.holdsPrice.has(el) && el.children.length < 2 && !el.querySelector('img, [style*="background"]');
}

function placeWeight(el: Element, root: Element | null): number {
  if (root?.contains(el)) return 1.5;
  return el.closest(ASIDE) ? 0.5 : 1;
}

function scoreGroup(members: Element[], page: Page, words: string[], root: Element | null, minCards: number): Group | null {
  const titles = new Map<Element, string>();
  const targets = new Map<Element, string>();
  for (const m of members) {
    const link = page.holdsLink.has(m) ? mainLink(page, m) : null;
    if (!link) continue;
    titles.set(m, link.text);
    targets.set(m, link.url);
  }
  let cards = members.filter((m) => titles.has(m));
  if (cards.length < minCards) return null;
  if (share(cards.length, members.length) < MIN_SHARE) {
    // Odd siblings (a sort bar, a banner): keep only members sharing every class the cards have in common.
    const common = Array.from(cards[0]!.classList).filter((c) => isStableClass(c) && cards.every((k) => k.classList.contains(c)));
    if (common.length === 0) return null;
    members = members.filter((m) => common.every((c) => m.classList.contains(c)));
    cards = members.filter((m) => titles.has(m));
    if (share(cards.length, members.length) < MIN_SHARE) return null;
  }
  const priceRate = share(count(cards, (c) => page.holdsPrice.has(c)), cards.length);
  const queryRate = cards.reduce((s, c) => s + coverage(titles.get(c)!, words), 0) / cards.length;
  const place = cards.reduce((s, c) => s + placeWeight(c, root), 0) / cards.length;
  // A copy the page keeps hidden (another view of the same list) is not what the user sees.
  const shown = 1 - HIDDEN_DISCOUNT * share(count(cards, (c) => page.hidden.has(c)), cards.length);
  // The query's words weigh most: a carousel of priced "news" can sit next to results whose prices are hidden.
  const score = Math.log2(1 + cards.length) * (0.5 + 0.5 * priceRate) * (0.1 + queryRate) * place * shown;
  const bare = count(cards, (c) => isBareLink(page, c)) * 2 > cards.length;
  return { members, cards, targets, bare, priceRate, score };
}

/** Every outer card holding several inner ones holds ones leading to different addresses (as a grid row does). */
function distinctTargets(inner: Group, byOuter: Map<Element, Element[]>): boolean {
  const several = [...byOuter.values()].filter((list) => list.length > 1);
  const distinct = count(several, (list) => new Set(list.map((c) => inner.targets.get(c))).size === list.length);
  return share(distinct, several.length) >= MIN_SHARE;
}

/**
 * Groups nested in groups. A container holding several cards each (a grid row) is dropped in favour of the
 * cards — only when those inner "cards" are card-like: not bare text links, leading to different addresses,
 * priced at least about as often. Otherwise the inner group is a part of each card (its name heading, its
 * price box, its "details" link) and is dropped in favour of the card when nearly every card holds it.
 */
function pruneNested(groups: Group[]): Group[] {
  const owner = new Map<Element, Group>();
  for (const g of groups) for (const c of g.cards) owner.set(c, g);
  const dropped = new Set<Group>();
  for (const inner of groups) {
    const per = new Map<Group, Map<Element, Element[]>>();
    for (const c of inner.cards) {
      for (let a = c.parentElement; a; a = a.parentElement) {
        const outer = owner.get(a);
        if (!outer || outer === inner) continue;
        const byOuter = per.get(outer) ?? new Map<Element, Element[]>();
        const list = byOuter.get(a);
        if (list) list.push(c);
        else byOuter.set(a, [c]);
        per.set(outer, byOuter);
      }
    }
    for (const [outer, byOuter] of per) {
      const inside = [...byOuter.values()].reduce((s, list) => s + list.length, 0);
      const row =
        inside / byOuter.size >= 1.5 &&
        !inner.bare &&
        inner.priceRate >= outer.priceRate - 0.1 &&
        distinctTargets(inner, byOuter);
      if (row) dropped.add(outer);
      else if (inside >= MIN_SHARE * inner.cards.length && byOuter.size >= MIN_SHARE * outer.cards.length) dropped.add(inner);
    }
  }
  return groups.filter((g) => !dropped.has(g));
}

// ---------------------------------------------------------------------------------------------------------
// Fields

/**
 * The element most cards agree on: each card's chosen element gives a card-relative selector; the selector
 * picking the chosen element in most cards wins, provided it finds an element passing `ok` in ≥ 90% of cards.
 */
function generalise(cards: Element[], chosen: (Element | null)[], ok: (el: Element) => boolean): string | null {
  const votes = new Map<string, number>();
  cards.forEach((c, i) => {
    const el = chosen[i];
    if (!el) return;
    const sel = relativeSelector(el, c);
    votes.set(sel, (votes.get(sel) ?? 0) + 1);
  });
  let best: { sel: string; agree: number } | null = null;
  for (const [sel] of [...votes].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
    const picks = cards.map((c) => pick(c, sel));
    if (share(count(picks, (p) => p !== null && ok(p)), cards.length) < MIN_SHARE) continue;
    const agree = picks.reduce((n, p, i) => n + (p !== null && p === chosen[i] ? 1 : 0), 0);
    if (!best || agree > best.agree) best = { sel, agree };
  }
  return best?.sel ?? null;
}

const isHeading = (el: Element): boolean => /^H[1-6]$/.test(el.tagName);

/** The product name: a store link or heading, preferably long and holding words of the query, never a price. */
function titleElement(card: Element, page: Page, words: string[]): Element | null {
  let best: Element | null = null;
  let bestScore = 0;
  for (const el of within(card)) {
    const link = page.links.has(el);
    const heading = isHeading(el);
    if (!link && !heading && el.children.length > 0) continue;
    const t = textOf(page, el);
    if (t.length < 3) continue;
    let s = Math.min(t.length, 60) + (link ? 50 : 0) + (heading ? 50 : 0) - (link || heading ? 0 : 30);
    s += 60 * coverage(t, words);
    if (page.holdsPrice.has(el)) s -= 200;
    if (stockFromText(t) !== null) s -= 100;
    if (s > bestScore) {
      best = el;
      bestScore = s;
    }
  }
  return best;
}

/** The link the name leads to: the name itself, its enclosing link, a link inside it, or the card's first. */
function urlElement(card: Element, title: Element, page: Page): Element | null {
  if (page.links.has(title)) return title;
  const around = title.closest('a[href]');
  if (around && card.contains(around) && page.links.has(around)) return around;
  const inside = Array.from(title.querySelectorAll('a[href]')).find((a) => page.links.has(a));
  return inside ?? within(card).find((el) => page.links.has(el)) ?? null;
}

const unrelated = (el: Element, title: Element): boolean => !el.contains(title) && !title.contains(el);

function priceElements(card: Element, title: Element, page: Page): Element[] {
  return within(card).filter((el) => page.priceLike.has(el) && unrelated(el, title));
}

function stockElement(card: Element, title: Element, page: Page): Element | null {
  return (
    within(card).find((el) => {
      const t = textOf(page, el);
      return (
        t.length <= STOCK_TEXT_MAX &&
        /\p{L}/u.test(t) &&
        stockFromText(t) !== null &&
        unrelated(el, title) &&
        !page.holdsPrice.has(el)
      );
    }) ?? null
  );
}

/** Whether `selector` picks, in at least one card and never wrongly, an element saying the product is unavailable. */
function marksUnavailable(cards: Element[], selector: string): boolean {
  const texts = cards.flatMap((c) => {
    const el = pick(c, selector);
    return el ? [clean(el.textContent)] : [];
  });
  return texts.length > 0 && texts.every((t) => t.length <= STOCK_TEXT_MAX && stockFromText(t) === false);
}

/**
 * A badge that only unavailable products carry (nothing is written on the others): the selector most such
 * cards agree on, which on this page picks nothing but "unavailable" wording. Null when there is none.
 */
function unavailableBadge(cards: Element[], titles: Element[], page: Page): string | null {
  const votes = new Map<string, number>();
  cards.forEach((c, i) => {
    const said = within(c).filter((el) => {
      const t = textOf(page, el);
      return el !== c && t.length <= STOCK_TEXT_MAX && stockFromText(t) === false && unrelated(el, titles[i]!) && !page.holdsPrice.has(el);
    });
    // The innermost element saying it: the label itself rather than the box that may hold other labels too.
    for (const el of said.filter((x) => !said.some((y) => y !== x && x.contains(y)))) {
      const sel = relativeSelector(el, c);
      votes.set(sel, (votes.get(sel) ?? 0) + 1);
    }
  });
  const ranked = [...votes].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length);
  return ranked.find(([sel]) => marksUnavailable(cards, sel))?.[0] ?? null;
}

function imageOk(el: Element, pageUrl: string): boolean {
  return (el.tagName === 'IMG' ? imageFromImg(el, pageUrl) : imageFromBackground(el, pageUrl)) !== undefined;
}

function imageField(cards: Element[], pageUrl: string): ImageRead | undefined {
  const chosen = cards.map(
    (c) =>
      within(c).find((el) => el.tagName === 'IMG' && imageOk(el, pageUrl)) ??
      within(c).find((el) => /background-image/i.test(el.getAttribute('style') ?? '') && imageOk(el, pageUrl)) ??
      null,
  );
  const selector = generalise(cards, chosen, (el) => imageOk(el, pageUrl));
  if (selector === null) return undefined;
  return { selector, from: pick(cards[0]!, selector)?.tagName === 'IMG' ? 'img' : 'background' };
}

interface PriceOption extends PriceCandidate { struck: boolean; amountRate: number; votes: number }

/**
 * The price's VAT label: in its own text, or else in the element right after it when that one is a bare
 * label ("<span>246,00 zł</span><span>brutto</span>"). Never taken from a neighbour holding a number.
 */
function vatOf(el: Element): 'netto' | 'brutto' | null {
  const own = labelledVat(clean(el.textContent));
  if (own) return own;
  const next = clean(el.nextElementSibling?.textContent);
  return next.length <= LABEL_TEXT_MAX && !/\d/.test(next) ? labelledVat(next) : null;
}

function majorityLabel(picks: (Element | null)[]): 'netto' | 'brutto' | null {
  const said = picks.filter((p): p is Element => p !== null && clean(p.textContent) !== '');
  for (const vat of ['netto', 'brutto'] as const) {
    if (count(said, (p) => vatOf(p) === vat) * 2 > said.length) return vat;
  }
  return null;
}

const positional = (selector: string): boolean => selector.includes(':nth-of-type(');

function priceOrder(preferVat: 'netto' | 'brutto') {
  const rank = (p: PriceOption) => (p.vat === preferVat ? 0 : p.vat ? 1 : 2);
  return (a: PriceOption, b: PriceOption): number =>
    Number(a.struck) - Number(b.struck) ||
    rank(a) - rank(b) ||
    b.amountRate - a.amountRate ||
    Number(positional(a.read.selector)) - Number(positional(b.read.selector)) ||
    b.votes - a.votes ||
    a.read.selector.length - b.read.selector.length;
}

/**
 * Every selector reading an amount in most cards; selectors giving the same amounts on every card are one
 * proposal. Order: labelled as `preferVat` → labelled otherwise → unlabelled; struck-through ones last.
 */
function priceCandidates(cards: Element[], titles: Element[], page: Page, preferVat: 'netto' | 'brutto'): PriceCandidate[] {
  const votes = new Map<string, number>();
  cards.forEach((c, i) => {
    for (const el of priceElements(c, titles[i]!, page)) {
      const sel = relativeSelector(el, c);
      votes.set(sel, (votes.get(sel) ?? 0) + 1);
    }
  });
  const order = priceOrder(preferVat);
  const byAmounts = new Map<string, PriceOption>();
  for (const [selector, v] of votes) {
    const picks = cards.map((c) => pick(c, selector));
    const texts = picks.map((p) => clean(p?.textContent));
    if (share(count(texts, Boolean), cards.length) < MIN_SHARE) continue;
    const amounts = texts.map((t) => parsePrice(t, PRICE_DEFAULTS).amount);
    const amountRate = share(count(amounts, (a) => a !== null), cards.length);
    if (amountRate < MIN_AMOUNT_SHARE) continue;
    const struck = picks.some((p) => p?.closest(STRUCK));
    const option: PriceOption = { read: { selector }, vat: majorityLabel(picks), struck, amountRate, votes: v };
    const key = `${amounts.join('|')}${struck ? '~' : ''}`;
    const held = byAmounts.get(key);
    if (!held || order(option, held) < 0) byAmounts.set(key, option);
  }
  return [...byAmounts.values()].sort(order).map(({ read, vat }) => ({ read, vat }));
}

function buildGuess(group: Group, doc: Document, page: Page, words: string[], o: GuessOptions, minCards: number): CardGuess | null {
  const { members, cards: linked } = group;
  const card = groupSelector(members) ?? (linked.length < members.length ? groupSelector(linked) : null);
  if (!card) return null;
  const titled = Array.from(doc.querySelectorAll(card)).flatMap((c) => {
    const title = titleElement(c, page, words);
    const url = title ? urlElement(c, title, page) : null;
    return title && url ? [{ c, title, url }] : [];
  });
  if (titled.length < minCards) return null;
  const cards = titled.map((t) => t.c);
  const titles = titled.map((t) => t.title);

  const titleSel = generalise(cards, titles, (el) => textOf(page, el) !== '');
  const urlSel = generalise(cards, titled.map((t) => t.url), (el) => page.links.has(el));
  if (titleSel === null || urlSel === null) return null;
  const stockSel = generalise(
    cards,
    cards.map((c, i) => stockElement(c, titles[i]!, page)),
    (el) => stockFromText(textOf(page, el)) !== null,
  );
  // No wording on (nearly) every card: the store may mark only the products it does not have.
  const badgeSel = stockSel === null ? unavailableBadge(cards, titles, page) : null;
  const availability: AvailabilityRead | null =
    stockSel !== null ? { selector: stockSel } : badgeSel !== null ? { selector: badgeSel, whenAbsent: 'in-stock' } : null;
  const image = imageField(cards, page.pageUrl);
  const guess: CardGuess = {
    card,
    fields: {
      title: { selector: titleSel },
      url: { selector: urlSel, attr: 'href' },
      ...(availability ? { availability } : {}),
      ...(image ? { image } : {}),
    },
    prices: priceCandidates(cards, titles, page, o.preferVat),
  };
  return acceptable(guess, doc, page.pageUrl, minCards) ? guess : null;
}

/** The reader built from the guess must find enough cards, with at most 10% of matches skipped. */
function acceptable(g: CardGuess, doc: Document, pageUrl: string, minCards: number): boolean {
  const run = readCards(doc, pageUrl, {
    id: 'guess',
    homeUrl: pageUrl,
    ...PRICE_DEFAULTS,
    card: g.card,
    fields: { ...g.fields, price: g.prices[0]?.read ?? { selector: '' } },
  });
  return run.products.length >= minCards && run.products.length >= MIN_SHARE * run.matched;
}

// ---------------------------------------------------------------------------------------------------------
// Public API

/** Ranked proposals (best first) for the product cards on a results page; [] when nothing qualifies. */
export function guessCards(doc: Document, pageUrl: string, query: string, o: GuessOptions): CardGuess[] {
  const minCards = o.minCards ?? DEFAULT_MIN_CARDS;
  const page = readPage(doc, pageUrl);
  const words = tokenize(query);
  const root = contentRoot(doc, page);
  const groups = [...page.groups.values()]
    .filter((members) => members.length >= minCards)
    .flatMap((members) => scoreGroup(members, page, words, root, minCards) ?? []);
  const ranked = pruneNested(groups).sort((a, b) => b.score - a.score);
  // Far weaker groups (menus, footers) are not worth proposing, nor the full-page selector work they cost.
  const worth = ranked.filter((g) => g.score >= WORTH_SHARE * ranked[0]!.score);

  const guesses: CardGuess[] = [];
  for (const group of worth.slice(0, MAX_GUESSES * 2)) {
    const g = buildGuess(group, doc, page, words, o, minCards);
    if (g && !guesses.some((x) => x.card === g.card)) guesses.push(g);
    if (guesses.length === MAX_GUESSES) break;
  }
  return guesses;
}

/** Z elementu wskazanego w jednej karcie: odczyt względny, trafiający w ≥ 90% kart; inaczej null. */
export function fieldFromPick(doc: Document, card: string, picked: Element): FieldRead | null {
  let cards: Element[];
  try {
    cards = Array.from(doc.querySelectorAll(card));
  } catch {
    return null;
  }
  const owner = cards.find((c) => c.contains(picked));
  if (!owner) return null;
  const selector = relativeSelector(picked, owner);
  const needsText = clean(picked.textContent) !== '';
  const hits = count(cards, (c) => {
    const el = pick(c, selector);
    return el !== null && (!needsText || clean(el.textContent) !== '');
  });
  return share(hits, cards.length) >= MIN_SHARE ? { selector } : null;
}

/**
 * From a badge clicked on any unavailable product: a read that marks only such products, the others being
 * in stock. Null when the clicked element does not say "unavailable" or its selector picks other wording too.
 */
export function badgeFromPick(doc: Document, card: string, picked: Element): AvailabilityRead | null {
  let cards: Element[];
  try {
    cards = Array.from(doc.querySelectorAll(card));
  } catch {
    return null;
  }
  const owner = cards.find((c) => c.contains(picked));
  if (!owner || owner === picked || stockFromText(clean(picked.textContent)) !== false) return null;
  const selector = relativeSelector(picked, owner);
  return marksUnavailable(cards, selector) ? { selector, whenAbsent: 'in-stock' } : null;
}

/** Z nazw dwóch pierwszych produktów: selektor karty (≥ 3 trafienia); inaczej null. */
export function cardFromPicks(doc: Document, first: Element, second: Element): string | null {
  if (first.contains(second) || second.contains(first)) return null;
  const firstLine = new Set<Element>();
  for (let a: Element | null = first; a; a = a.parentElement) firstLine.add(a);
  let common: Element | null = second;
  while (common && !firstLine.has(common)) common = common.parentElement;
  if (!common) return null;
  const childOf = (el: Element): Element => {
    let cur = el;
    while (cur.parentElement !== common) cur = cur.parentElement!;
    return cur;
  };
  const cardA = childOf(first);
  const cardB = childOf(second);
  if (cardA.tagName !== cardB.tagName) return null;

  // The name must sit in the same place in both cards: a selector made in one card finds it in the other.
  const inA = relativeSelector(first, cardA);
  const inB = relativeSelector(second, cardB);
  const nameSel = pick(cardB, inA) === second ? inA : pick(cardA, inB) === first ? inB : null;
  if (nameSel === null) return null;

  const { groups, keyOf } = structure(Array.from(doc.querySelectorAll('*')));
  // A card names one product: an element holding several names in that place is a whole list.
  const namesIn = (card: Element, name: Element) => count(groups.get(keyOf.get(name)!) ?? [], (e) => card.contains(e));
  if (namesIn(cardA, first) > 1 || namesIn(cardB, second) > 1) return null;
  const siblings = groups.get(keyOf.get(cardA)!) ?? [];
  const cards = siblings.filter((c) => clean(pick(c, nameSel)?.textContent) !== '');
  if (cards.length < DEFAULT_MIN_CARDS) return null;
  return groupSelector(cards);
}
