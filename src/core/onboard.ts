// The developer tool that onboards a store on its own: from pages already loaded it proposes a recipe, the
// language of the words the store's search understands, and its shipping terms. Pure: no browser, no network.
// See docs/superpowers/specs (wspierane hurtownie, §6). A wrong price or a wrong "in stock" is worse than no
// recipe, and made-up shipping data is worse than none: everything not read on the page is left out.
import { createMatcher } from '../shared/filter';
import { withPartWords } from '../shared/partWords';
import { PHONES } from '../shared/phonesData';
import { labelledVat, parsePrice } from '../shared/price';
import { MAX_RECIPE_TEXT, type StoreRecipe } from '../shared/recipe';
import type { QueryLang, ShippingInfo, ShippingMethod } from '../shared/shipping';
import { CHALLENGE_SELECTORS } from './adapter';
import { isStoreUrl } from './diagnostics';
import { guessCards } from './guess';
import { type CardReader, type CardRun, readCard } from './recipeAdapter';
import { recipeIdForHost } from './recipeStore';
import { checkRun, findEmptySelector, NONSENSE_QUERY, priceRate, searchFromObservation } from './teachChecks';
import { buildRecipe, CURRENCY_SIGN, type Draft, draftFromGuess, hostName, readingOf, readTrial } from './teachDraft';

// ---------------------------------------------------------------------------------------------------------------
// Platform and search address

export type Platform = 'idosell' | 'prestashop' | 'shopgold' | 'woocommerce' | 'shoper' | 'unknown';

/** Most specific first: a page names its own platform, rarely another one. */
const PLATFORM_SIGNS: [Exclude<Platform, 'unknown'>, RegExp][] = [
  ['idosell', /idosell|iai-shop/i],
  ['shopgold', /shopgold/i],
  ['shoper', /\bshoper\b/i],
  ['prestashop', /prestashop/i],
  ['woocommerce', /woocommerce/i],
];

export function detectPlatform(html: string): Platform {
  return PLATFORM_SIGNS.find(([, sign]) => sign.test(html))?.[0] ?? 'unknown';
}

/**
 * Search paths of the platforms whose search address is known; Shoper's is not, so it has none. ShopGold's
 * `?postget=tak&szukaj=` searches the exact phrase (4repair.pl: 0 products); the path form searches the words.
 */
const SEARCH_PATHS: Partial<Record<Platform, string>> = {
  idosell: '/search.php?text={query}',
  prestashop: '/szukaj?controller=search&s={query}',
  shopgold: '/szukaj.html/szukaj={query}/fraza=nie/opis=nie',
  woocommerce: '/?s={query}&post_type=product',
};

/** Wzór adresu wyszukiwania z dokładnie jednym {query}; null dla 'unknown'. */
export function searchTemplateFor(p: Platform, origin: string): string | null {
  const path = SEARCH_PATHS[p];
  if (!path) return null;
  try {
    return `${new URL(origin).origin}${path}`;
  } catch {
    return null;
  }
}

/** Hidden fields that hold a per-visit value: a template keeping one would send a stale value. */
const VOLATILE_FIELD = /token|csrf|nonce|session|sid$/i;

/** The field a search form types the query into: a search field, else the first text field. */
function queryField(form: HTMLFormElement): HTMLInputElement | null {
  const named = (sel: string): HTMLInputElement | null =>
    Array.from(form.querySelectorAll<HTMLInputElement>(sel)).find((i) => i.name !== '') ?? null;
  return named('input[type="search" i]') ?? named('input[type="text" i], input:not([type])');
}

const SEARCH_HINT = /search|szukaj|wyszuk/i;

/**
 * How surely a form says it searches: its address does (3), a search field or role (2), "search"/"szukaj" in
 * its own or its query field's name (1); 0 when nothing does. A name alone is the weakest sign: 4gsm.pl's
 * `search-id__form` looks up a product by its number, its real search form comes after it.
 */
function searchStrength(form: HTMLFormElement): number {
  if (SEARCH_HINT.test(form.getAttribute('action') ?? '')) return 3;
  if (form.querySelector('input[type="search" i]') !== null || form.getAttribute('role') === 'search') return 2;
  const field = queryField(form);
  return SEARCH_HINT.test(`${form.id} ${form.className} ${field?.name ?? ''} ${field?.id ?? ''}`) ? 1 : 0;
}

/**
 * Wzór z formularza GET na stronie; null gdy go nie ma albo jest w formularzu z polem hasła. Only forms that
 * look like a search count, the surest first: any other GET form (a newsletter's) would make a template that
 * sends the query there.
 */
export function searchTemplateFromForm(doc: Document, pageUrl: string): string | null {
  const forms = Array.from(doc.querySelectorAll('form'))
    .map((form) => ({ form, strength: searchStrength(form) }))
    .filter((f) => f.strength > 0)
    .sort((a, b) => b.strength - a.strength)
    .map((f) => f.form);
  for (const form of forms) {
    if (((form.getAttribute('method') ?? '').trim().toLowerCase() || 'get') !== 'get') continue;
    if (form.querySelector('input[type="password" i]')) continue;
    const field = queryField(form);
    if (!field) continue;
    let action: URL;
    try {
      action = new URL(form.getAttribute('action') || pageUrl, pageUrl);
    } catch {
      continue;
    }
    // A GET form replaces the query string of its action with its fields, in document order.
    action.search = '';
    action.hash = '';
    const params = new URLSearchParams();
    for (const input of Array.from(form.querySelectorAll<HTMLInputElement>('input[name]'))) {
      if (input === field) params.append(input.name, NONSENSE_QUERY);
      else if (input.type === 'hidden' && !input.disabled && !VOLATILE_FIELD.test(input.name)) params.append(input.name, input.value);
    }
    action.search = params.toString();
    const search = searchFromObservation({ query: NONSENSE_QUERY, pageUrl, resultUrl: action.href, inputSelector: 'input' });
    if (search.kind === 'url') return search.template;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Hints (onboarding/hints.json)

/**
 * What a human found out about a store that the automaton cannot read: the search address (in place of the
 * detected one, checked the same way) and the VAT mode of prices that carry no label (a label on the page
 * always wins). `note` says where it was found.
 */
export interface OnboardHint { vat?: 'netto' | 'brutto'; search?: string; note: string }

const HINT_KEYS = new Set(['vat', 'search', 'note']);

/**
 * Hints by host (without www.); a malformed entry is left out and its host named in `rejected`, and so is an
 * entry whose host an earlier entry already gave ("www.a.pl" and "a.pl").
 */
export function parseHints(raw: unknown): { hints: Record<string, OnboardHint>; rejected: string[] } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { hints: {}, rejected: ['(plik)'] };
  const hints: Record<string, OnboardHint> = {};
  const rejected: string[] = [];
  const seen = new Set<string>();
  for (const [key, entry] of Object.entries(raw)) {
    const host = key.trim().toLowerCase().replace(/^www\./, '');
    const e = entry as Record<string, unknown>;
    const ok =
      !seen.has(host) &&
      typeof entry === 'object' && entry !== null && !Array.isArray(entry) &&
      Object.keys(e).every((k) => HINT_KEYS.has(k)) &&
      typeof e.note === 'string' && e.note.trim() !== '' &&
      (e.vat === undefined || e.vat === 'netto' || e.vat === 'brutto') &&
      (e.search === undefined || typeof e.search === 'string');
    seen.add(host);
    if (!ok) {
      rejected.push(key);
      continue;
    }
    hints[host] = {
      ...(e.vat !== undefined ? { vat: e.vat as 'netto' | 'brutto' } : {}),
      ...(e.search !== undefined ? { search: e.search as string } : {}),
      note: e.note as string,
    };
  }
  return { hints, rejected };
}

/**
 * The hints of onboarding/hints.json (`text`; null without the file), or why the run must stop: a file that is
 * not a JSON object or any entry rejected. A hint silently lost would let the automaton guess what a human
 * already found out.
 */
export function hintsFromFile(text: string | null): { hints: Record<string, OnboardHint> } | { stop: string } {
  if (text === null) return { hints: {} };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { stop: `onboarding/hints.json nie jest poprawnym JSON-em: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { stop: 'onboarding/hints.json nie jest obiektem podpowiedzi { "<host>": {…} }' };
  const { hints, rejected } = parseHints(raw);
  if (rejected.length > 0) {
    return { stop: `onboarding/hints.json: odrzucone podpowiedzi (brak „note”, złe albo nieznane pole, albo host podany drugi raz, także z www.): ${rejected.join(', ')}` };
  }
  return { hints };
}

// ---------------------------------------------------------------------------------------------------------------
// Recipe from results pages

export const ONBOARD_QUERIES: readonly { query: string; lang: 'pl' | 'en' }[] = [
  { query: 'wyświetlacz iphone 13', lang: 'pl' },
  { query: 'bateria samsung a52', lang: 'pl' },
  { query: 'lcd iphone 13', lang: 'en' },
  { query: 'battery samsung a52', lang: 'en' },
];

/**
 * A language's second phrase when the store does not have the first one's product (Apple-only catalogues,
 * no Samsung A52 battery): loaded only when `fallbackQueries` asks for it, it then takes that language's
 * second phrase's place in every rule.
 */
export const ONBOARD_FALLBACKS: readonly { query: string; lang: 'pl' | 'en' }[] = [
  { query: 'bateria iphone 11', lang: 'pl' },
  { query: 'battery iphone 11', lang: 'en' },
];

/** `fallback`: the page of a language's fallback phrase (ONBOARD_FALLBACKS). */
export interface OnboardPage { query: string; lang: 'pl' | 'en'; doc: Document; url: string; fallback?: boolean }
export type OnboardProblem =
  | 'other-host' | 'challenge' | 'no-search' | 'no-cards' | 'runs-differ'
  | 'too-few' | 'not-cards' | 'few-prices' | 'vat-unknown' | 'vat-hint-conflict' | 'no-empty-sign';
export interface OnboardResult {
  /** null when a problem other than 'no-empty-sign' was found. */
  recipe: StoreRecipe | null;
  problems: OnboardProblem[];
  queryLang: QueryLang | null;
  /** Whether the VAT mode came from the store's hint (the prices carry no label). */
  vatFromHint: boolean;
  /** The first three products of the page the recipe was made on. */
  sample: { title: string; price: string; availability: string }[];
  cardsPerQuery: Record<string, number>;
  /** The fallback phrases that took a second phrase's place (`replaced`). */
  fallbacks: { query: string; replaced: string }[];
  /**
   * On the page the recipe was made on: cards marked unavailable by the out-of-stock badge, of all cards read
   * (the wizard's "N z M", for a human to compare with the page); null without such a badge.
   */
  outOfStock: { marked: number; total: number } | null;
}

const MIN_CARDS = 3;
const SAMPLE = 3;
const PRICE_DEFAULTS = { currency: 'PLN', vatMode: 'nieznane' } as const;
const NO_LEXICON = withPartWords({ synonyms: [], variants: [] });

/** Whether `template` holds exactly one {query} and leads to an https page of the store, short enough to save. */
export function usableSearchTemplate(homeUrl: string, template: string): boolean {
  if (template.length > MAX_RECIPE_TEXT || template.split('{query}').length !== 2) return false;
  try {
    const url = template.replace('{query}', 'x');
    return new URL(url).protocol === 'https:' && isStoreUrl(homeUrl, url);
  } catch {
    return false;
  }
}

function hasChallenge(doc: Document): boolean {
  return CHALLENGE_SELECTORS.some((sel) => doc.querySelector(sel) !== null);
}

function sameHost(homeUrl: string, url: string): boolean {
  try {
    return hostName(url) === hostName(homeUrl);
  } catch {
    return false;
  }
}

/**
 * A language works when each of its phrases (at least two) finds a product named as asked, one of them reads
 * ≥ 3 cards (a small catalogue may have only two products for a phrase: parts-store.pl), and no two of them
 * bring the same list. What else a search brings next to the products asked for (techpolis.pl lists every
 * iPhone's display, alphabetically) does not tell whether it understood the words: the program's own word
 * filter hides those. A list that stays the same whatever is asked (bestsellers) is not a search.
 */
function languageWorks(pages: { page: OnboardPage; run: CardRun }[]): boolean {
  const lists = pages.map(({ run }) => run.products);
  return (
    pages.length >= 2 &&
    pages.some(({ run }) => run.products.length >= MIN_CARDS) &&
    pages.every(({ page, run }) => findsAsked(page, run)) &&
    lists.every((a, i) => lists.every((b, j) => j <= i || !sameResultList(a, b)))
  );
}

/** Share of the smaller list's cards that, found in the other list too, make the two one list. */
const SAME_LIST_SHARE = 0.8;

/**
 * Whether two result lists are the same list: as sets of cards (address and title), sharing ≥ 80% of the
 * smaller one's cards. A list shown whatever is asked may come in another order or with a rotating item.
 */
export function sameResultList(a: readonly { url: string; title: string }[], b: readonly { url: string; title: string }[]): boolean {
  const key = (p: { url: string; title: string }): string => `${p.url}\n${p.title}`;
  const setA = new Set(a.map(key));
  const setB = new Set(b.map(key));
  const smaller = Math.min(setA.size, setB.size);
  if (smaller === 0) return setA.size === setB.size;
  const shared = [...setA].filter((k) => setB.has(k)).length;
  return shared >= SAME_LIST_SHARE * smaller;
}

/** At least one card named as the query asks (part words in either language). */
function findsAsked(page: OnboardPage, run: CardRun): boolean {
  const matches = createMatcher(page.query, NO_LEXICON, PHONES);
  return run.products.some((p) => matches(p.title));
}

/** At least half of the cards named as the query asks (part words in either language). */
function namedAsAsked(page: OnboardPage, run: CardRun): boolean {
  const matches = createMatcher(page.query, NO_LEXICON, PHONES);
  return run.products.filter((p) => matches(p.title)).length * 2 >= run.products.length;
}

/** At least three cards, half of them named as the query asks. */
const resultsAsAsked = (page: OnboardPage, run: CardRun): boolean => run.products.length >= MIN_CARDS && namedAsAsked(page, run);

function sampleOf(run: CardRun): OnboardResult['sample'] {
  return run.products.slice(0, SAMPLE).map((p) => ({
    title: p.title,
    price: p.price.text,
    // A card without the out-of-stock badge says nothing itself: show what the program concludes.
    availability: p.availabilityText || (p.inStock === true ? 'dostępny' : p.inStock === false ? 'niedostępny' : ''),
  }));
}

/** The wizard's out-of-stock count of a run (`readingOf`), when the draft reads an out-of-stock badge. */
function outOfStockOf(run: CardRun, d: Draft): OnboardResult['outOfStock'] {
  const reading = readingOf(run, d);
  return reading?.markedOut === undefined ? null : { marked: reading.markedOut, total: reading.count };
}

/**
 * Whether the page's own best guess reads a list of products named as asked: on a page where the first page's
 * reading found fewer than three cards, that reading does not fit the page ('runs-differ').
 */
function ownReadingFinds(page: OnboardPage, homeUrl: string): boolean {
  const own = guessCards(page.doc, page.url, page.query, { preferVat: 'brutto' })[0];
  if (!own) return false;
  const d = draftFromGuess(own);
  return resultsAsAsked(page, readTrial(d, page, homeUrl, 'PLN', d.priceVat ?? 'nieznane'));
}

/**
 * The reading every page is read with: the guesser's best draft on the first page (of the fixed phrases, not
 * a fallback) where it finds cards, its VAT mode from the price label, else from the hint; null without cards.
 */
function firstReading(pages: OnboardPage[], homeUrl: string, hint: { vat?: 'netto' | 'brutto' } | undefined) {
  for (const page of pages.filter((p) => !p.fallback)) {
    const guess = guessCards(page.doc, page.url, page.query, { preferVat: 'brutto' })[0];
    if (!guess) continue;
    const draft = draftFromGuess(guess);
    // The label next to the price wins; the hint's mode serves only prices that carry none.
    const vatMode = draft.priceVat ?? hint?.vat ?? null;
    const read = (p: OnboardPage): CardRun => readTrial(draft, p, homeUrl, 'PLN', vatMode ?? 'nieznane');
    return { start: page, draft, vatMode, read };
  }
  return null;
}

/** The fixed phrases' second pages that a language's fallback page replaces. */
function replacedPages(pages: OnboardPage[]): Map<OnboardPage, OnboardPage> {
  const replaced = new Map<OnboardPage, OnboardPage>();
  for (const fallback of pages.filter((p) => p.fallback)) {
    const second = pages.filter((p) => !p.fallback && p.lang === fallback.lang)[1];
    if (second) replaced.set(second, fallback);
  }
  return replaced;
}

/**
 * The fallback phrases to load after the four fixed ones: a language's, when its first phrase reads ≥ 3 cards
 * (one of them named as asked) and its second finds no product named as asked (its part of the language
 * rule). None after a bot check or
 * a page on another host (a final result), none when no page has cards.
 */
export function fallbackQueries(x: {
  homeUrl: string; pages: OnboardPage[]; hint?: { vat?: 'netto' | 'brutto' };
}): { query: string; lang: 'pl' | 'en' }[] {
  if (x.pages.some((p) => !sameHost(x.homeUrl, p.url) || hasChallenge(p.doc))) return [];
  const reading = firstReading(x.pages, x.homeUrl, x.hint);
  if (!reading) return [];
  return ONBOARD_FALLBACKS.filter(({ lang }) => {
    const [p1, p2] = x.pages.filter((p) => !p.fallback && p.lang === lang);
    if (p1 === undefined || p2 === undefined) return false;
    const run1 = reading.read(p1);
    // A first phrase that finds nothing asked fails the language whatever the fallback finds: no page for it.
    return run1.products.length >= MIN_CARDS && findsAsked(p1, run1) && !findsAsked(p2, reading.read(p2));
  }).map((f) => ({ ...f }));
}

export function buildOnboardResult(x: {
  homeUrl: string; name: string; searchTemplate: string;
  /** The four fixed phrases' pages, then the fallback phrases' pages (`fallback: true`) that were loaded. */
  pages: OnboardPage[]; emptyPage: { doc: Document; url: string };
  today: string;
  /** The store's hint (onboarding/hints.json): its VAT mode is used only when the prices carry no label. */
  hint?: { vat?: 'netto' | 'brutto' };
}): OnboardResult {
  const stop = (problems: OnboardProblem[]): OnboardResult => ({ recipe: null, problems, queryLang: null, sample: [], cardsPerQuery: {}, fallbacks: [], outOfStock: null, vatFromHint: false });

  const all = [...x.pages, x.emptyPage];
  const early: OnboardProblem[] = [];
  if (all.some((p) => !sameHost(x.homeUrl, p.url))) early.push('other-host');
  if (all.some((p) => hasChallenge(p.doc))) early.push('challenge');
  if (early.length > 0) return stop(early);
  if (!usableSearchTemplate(x.homeUrl, x.searchTemplate)) return stop(['no-search']);

  const problems = new Set<OnboardProblem>();
  const reading = firstReading(x.pages, x.homeUrl, x.hint);
  if (!reading) {
    return { recipe: null, problems: ['no-cards'], queryLang: null, sample: [], cardsPerQuery: Object.fromEntries(x.pages.map((p) => [p.query, 0])), fallbacks: [], outOfStock: null, vatFromHint: false };
  }

  const { start, draft, vatMode, read } = reading;
  const hintVat = x.hint?.vat ?? null;
  const vatConflict = draft.priceVat !== null && hintVat !== null && hintVat !== draft.priceVat;
  const vatFromHint = draft.priceVat === null && hintVat !== null;
  const runs = x.pages.map((page) => ({ page, run: read(page) }));
  const runOf = (page: OnboardPage): CardRun => runs.find((r) => r.page === page)!.run;
  // A language's fallback page takes its second phrase's place in every rule below; the replaced page still
  // counts where more pages make a check stricter (the "nothing found" sign).
  const replaced = replacedPages(x.pages);
  const ruled = runs.filter((r) => !replaced.has(r.page));
  const ruledPages = ruled.map((r) => r.page);

  const run1 = runOf(start);
  const firstProblem = checkRun(run1, MIN_CARDS);
  if (firstProblem) problems.add(firstProblem);
  // The second reading: the language's other page when the draft reads three cards there, else any other page
  // where it does. A same-language page it reads fewer on stays a short list, unless that page's own best guess
  // reads products as asked there: then the draft misses them.
  const enough = (p: OnboardPage): boolean => runOf(p).products.length >= MIN_CARDS;
  const sameLang = ruledPages.find((p) => p !== start && p.lang === start.lang);
  const second = sameLang && enough(sameLang) ? sameLang : ruledPages.find((p) => p !== start && enough(p));
  const run2 = second ? runOf(second) : null;
  const secondProblem = run2 ? checkRun(run2, MIN_CARDS) : 'too-few';
  if (secondProblem) problems.add(secondProblem);
  if (sameLang && sameLang !== second && ownReadingFinds(sameLang, x.homeUrl)) problems.add('runs-differ');

  if (vatMode === null) problems.add('vat-unknown');
  if (vatConflict) problems.add('vat-hint-conflict');

  const works = (lang: 'pl' | 'en'): boolean => languageWorks(ruled.filter((r) => r.page.lang === lang));
  const pl = works('pl');
  const en = works('en');
  const queryLang: QueryLang | null = pl && en ? 'both' : pl ? 'pl' : en ? 'en' : null;
  if (!queryLang) problems.add('no-cards');

  // The "nothing found" sign must be absent from every page that read as a results page.
  const resultDocs = runs.filter((r) => checkRun(r.run, MIN_CARDS) === null).map((r) => r.page.doc);
  const emptySelector = resultDocs.length > 0 ? findEmptySelector(x.emptyPage.doc, resultDocs) : null;
  if (!emptySelector) problems.add('no-empty-sign');

  const list = [...problems];
  const blocked = list.some((p) => p !== 'no-empty-sign');
  const priceText = run1.products.find((p) => CURRENCY_SIGN.test(p.price.text))?.price.text ?? '';
  const recipe =
    blocked || vatMode === null || !queryLang || !run2
      ? null
      : {
          ...buildRecipe({
            id: recipeIdForHost(x.homeUrl),
            name: x.name,
            homeUrl: x.homeUrl,
            loginUrl: x.homeUrl,
            taughtAt: x.today,
            currency: parsePrice(priceText, PRICE_DEFAULTS).currency,
            vatMode,
            search: { kind: 'url', template: x.searchTemplate },
            draft,
            checks: {
              empty: emptySelector ? { selector: emptySelector } : { unsure: true },
              login: { mode: 'none' },
              priceRate: Math.min(priceRate(run1), priceRate(run2)),
            },
          }),
          queryLang,
        };

  return {
    recipe,
    problems: list,
    queryLang,
    sample: sampleOf(run1),
    outOfStock: outOfStockOf(run1, draft),
    vatFromHint,
    cardsPerQuery: Object.fromEntries(runs.map((r) => [r.page.query, r.run.products.length])),
    fallbacks: [...replaced].map(([second, fallback]) => ({ query: fallback.query, replaced: second.query })),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Delivery page

/**
 * A word for delivery: not "Power Delivery" (USB-C charging: gsm-club.pl's category and products) nor
 * "dostawca" (a supplier: the cookie banner's vendors).
 */
const DELIVERY_WORD = /(?<!power[\s_-]?)(?:dostaw(?!c)|wysy[łl]k|shipping|delivery)/i;
/** Longer link texts are banners or articles that mention delivery in passing (telesalon.pl's case banner). */
const MAX_LINK_LABEL = 50;

/**
 * Odnośnik do strony dostawy: https, na hoście sklepu, nie sama strona główna. Takes the link both labelled
 * and addressed as delivery, else one of the two, the first on the page among equals: ishoptor.pl's
 * "Adresy dostaw" (the customer's address book) is only labelled so, its "Koszty dostawy" is both. The home
 * page counts under its own address and under the one it loaded at (parts4phones.eu/index.php).
 */
export function deliveryLinkOf(doc: Document, homeUrl: string): string | null {
  const samePage = (url: URL): boolean =>
    [homeUrl, doc.URL].some((page) => {
      try {
        const p = new URL(page);
        return url.pathname === p.pathname && url.search === p.search;
      } catch {
        return false;
      }
    });
  let best: { url: string; score: number } | null = null;
  for (const a of Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href]'))) {
    let url: URL;
    try {
      url = new URL(a.href);
    } catch {
      continue;
    }
    url.hash = '';
    if (url.protocol !== 'https:' || !sameHost(homeUrl, url.href)) continue;
    if (samePage(url)) continue;
    const label = (a.textContent ?? '').replace(/\s+/g, ' ').trim();
    let path = url.pathname;
    try {
      path = decodeURIComponent(path);
    } catch {
      // an address that is not valid percent-encoding is read as it stands
    }
    const score = (label.length <= MAX_LINK_LABEL && DELIVERY_WORD.test(label) ? 1 : 0) + (DELIVERY_WORD.test(path) ? 1 : 0);
    if (score > (best?.score ?? 0)) best = { url: url.href, score };
  }
  return best?.url ?? null;
}

// ---------------------------------------------------------------------------------------------------------------
// Shipping

const SKIPPED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG']);
const BLOCK =
  /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|BR|DD|DIV|DL|DT|FIELDSET|FIGCAPTION|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|SECTION|TABLE|TBODY|THEAD|TFOOT|TR|UL)$/;

/** The page's visible text as lines, a line per block (a table row is one line). */
function linesOf(doc: Document): string[] {
  let out = '';
  const walk = (el: Element): void => {
    for (const node of Array.from(el.childNodes)) {
      // A line break in the source is not one on the page: only blocks start lines (a cell per source line
      // must still give one line per table row).
      if (node.nodeType === 3) out += (node.nodeValue ?? '').replace(/\s+/g, ' ');
      else if (node.nodeType === 1) {
        const child = node as Element;
        if (SKIPPED.has(child.tagName.toUpperCase()) || child.hasAttribute('hidden')) continue;
        const block = BLOCK.test(child.tagName.toUpperCase());
        out += block ? '\n' : ' ';
        walk(child);
        out += block ? '\n' : ' ';
      }
    }
  };
  if (doc.body) walk(doc.body);
  return out
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** A line cut into sentences: at ". " / "! " / "? " before a word, and at " | " or " • ". */
const sentencesOf = (line: string): string[] =>
  line
    .split(/(?<=[.!?])\s+(?=[^\d\s])|\s+[|•]\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

/** Lowercase without diacritics, punctuation kept (amounts must survive). */
const fold = (s: string): string => s.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '');

const AMOUNT_SRC = String.raw`(\d{1,3}(?: \d{3})+|\d+)(?:[.,](\d{1,2}))?\s*(?:zl|pln)(?![a-z])`;
const AMOUNT = new RegExp(AMOUNT_SRC, 'g');
const FREE = String.raw`(?:darmow|bezplatn)[a-z]*`;
const SHIP = String.raw`(?:dostaw|wysylk)[a-z]*`;
const WORDS = String.raw`(?:\s+[a-z]+){0,3}?`;
const THRESHOLDS = [
  // „Darmowa dostawa (dla zamówień) (już) od 300 zł”
  new RegExp(String.raw`${FREE}\s+${SHIP}${WORDS}\s+od\s+${AMOUNT_SRC}`),
  // „Wysyłka (jest) bezpłatna (już) od 300 zł”
  new RegExp(String.raw`${SHIP}${WORDS}\s+${FREE}${WORDS}\s+od\s+${AMOUNT_SRC}`),
  // „Od 250 zł darmowa dostawa”
  new RegExp(String.raw`od\s+${AMOUNT_SRC}\s*[-–—:,]?\s*${FREE}\s+${SHIP}`),
];
// Whole words only: "kurierska" (a bag) or "groups" name no carrier.
const CARRIER = /(?<![a-z])(inpost|paczkomat[a-z]{0,2}|dpd|dhl|gls|ups|pocztex[a-z]{0,2}|orlen paczk[a-z]{0,2}|kurier(?:em|a|ski|skiem)?)(?![a-z])/;
const NOT_COUNTED = /pobrani|odbior osobist|zagranic/;
const STARTING_AT = /(?:^|[^a-z])(od|from)\s*$/;
const MAX_LABEL = 80;

const amountOf = (whole: string, decimals: string | undefined): number =>
  Number(`${whole.replace(/ /g, '')}.${decimals ?? '0'}`);

/** The free-shipping threshold of a sentence; null when it has none. */
function thresholdIn(sentence: string): number | null {
  const s = fold(sentence);
  for (const re of THRESHOLDS) {
    const m = re.exec(s);
    if (m) return amountOf(m[1]!, m[2]);
  }
  return null;
}

/** A delivery method of a sentence: a carrier and exactly one amount that is not a starting price. */
function methodIn(sentence: string): ShippingMethod | null {
  const s = fold(sentence);
  // The label is cut out of the sentence at the amount's place, which needs `fold` to keep every length.
  if (s.length !== sentence.length || !CARRIER.test(s) || NOT_COUNTED.test(s)) return null;
  const amounts = [...s.matchAll(AMOUNT)];
  const only = amounts[0];
  if (amounts.length !== 1 || !only || STARTING_AT.test(s.slice(0, only.index))) return null;
  const label = (sentence.slice(0, only.index) + sentence.slice(only.index + only[0].length))
    .replace(/(?<!\p{L})(netto|brutto)(?!\p{L})/giu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:|,]+|[\s\-–—:|,]+$/g, '');
  if (label === '' || label.length > MAX_LABEL) return null;
  return { label, cost: amountOf(only[1]!, only[2]) };
}

type Vat = 'netto' | 'brutto';
/** `vats`: labels in the sentences of the threshold and methods; `pageVats`: labels anywhere on the page. */
interface PageTerms { url: string; freeFrom: number[]; methods: ShippingMethod[]; vats: Set<Vat>; pageVats: Set<Vat> }

function termsOf(doc: Document, url: string): PageTerms {
  const terms: PageTerms = { url, freeFrom: [], methods: [], vats: new Set(), pageVats: new Set() };
  const methodVats = new Set<Vat>();
  for (const sentence of linesOf(doc).flatMap(sentencesOf)) {
    const vat = labelledVat(sentence);
    if (vat) terms.pageVats.add(vat);
    const free = thresholdIn(sentence);
    if (free !== null) {
      terms.freeFrom.push(free);
      if (vat) terms.vats.add(vat);
      continue;
    }
    const method = methodIn(sentence);
    if (method && !terms.methods.some((m) => m.label === method.label && m.cost === method.cost)) {
      terms.methods.push(method);
      if (vat) methodVats.add(vat);
    }
  }
  for (const v of methodVats) terms.vats.add(v);
  return terms;
}

/** Propozycja z tekstu strony głównej i strony dostawy; pola, których nie znalazł, są nieobecne. */
export function proposeShipping(docs: { doc: Document; url: string }[], today: string): Partial<ShippingInfo> {
  const pages = docs.map((d) => termsOf(d.doc, d.url));
  const withMethods = pages.find((p) => p.methods.length > 0);
  // The page listing the methods is the delivery page: its threshold wins over a banner elsewhere.
  const withFree = withMethods?.freeFrom.length ? withMethods : pages.find((p) => p.freeFrom.length > 0);
  if (!withMethods && !withFree) return {};

  const out: Partial<ShippingInfo> = { currency: 'PLN', checkedAt: today, sourceUrl: (withMethods ?? withFree)!.url };
  const vats = new Set<Vat>();
  const pageVats = new Set<Vat>();
  for (const p of new Set([withFree, withMethods])) for (const v of p?.pageVats ?? []) pageVats.add(v);
  if (withFree) {
    // Two different thresholds on one page (per carrier, per region...): which one applies is not ours to guess.
    const values = new Set(withFree.freeFrom);
    if (values.size === 1) out.freeFrom = withFree.freeFrom[0]!;
    for (const v of withFree.vats) vats.add(v);
  }
  if (withMethods) {
    out.methods = [...withMethods.methods].sort((a, b) => a.cost - b.cost);
    for (const v of withMethods.vats) vats.add(v);
  }
  // The label next to the amounts first; else what the page says elsewhere ("Cena netto" over a table,
  // "Wszystkie ceny są cenami netto"); unlabelled → brutto. Labelled both ways: which one the amounts are
  // is not known, and a wrong VAT is a wrong price, so no VAT (the proposal will not pass sanitizeShipping).
  const labels = vats.size > 0 ? vats : pageVats;
  if (labels.size <= 1) out.vat = [...labels][0] ?? 'brutto';
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Trimmed page

/**
 * Which cards (indices among the elements matching `r.card`) a fixture keeps: the first `n`. When none of them
 * reads as unavailable but a later card does, the first `n − 1` and that card, so the fixture pins the
 * unavailable reading (a badge-only store's first cards are often all in stock).
 */
export function fixtureCards(doc: Document, pageUrl: string, r: CardReader, n: number): number[] {
  const cards = Array.from(doc.querySelectorAll(r.card));
  const first = Array.from({ length: Math.min(n, cards.length) }, (_, i) => i);
  const unavailable = (i: number): boolean => readCard(cards[i]!, pageUrl, r)?.inStock === false;
  if (first.some(unavailable)) return first;
  const later = cards.findIndex((_, i) => i >= n && unavailable(i));
  return later === -1 ? first : [...first.slice(0, n - 1), later];
}

/**
 * Okrojona strona: karty `which` (pierwsze `which`, gdy to liczba; inaczej te o podanych numerach) z ich przodkami
 * aż do <body>, bez <script>/<style>/komentarzy.
 */
export function trimResultsPage(doc: Document, card: string, which: number | readonly number[]): string {
  const copy = doc.cloneNode(true) as Document;
  const all = Array.from(copy.querySelectorAll(card));
  const cards = typeof which === 'number' ? all.slice(0, which) : all.filter((_, i) => which.includes(i));
  const keep = new Set<Element>();
  for (const c of cards) for (let el: Element | null = c; el && !keep.has(el); el = el.parentElement) keep.add(el);
  const prune = (el: Element): void => {
    for (const child of Array.from(el.children)) {
      if (cards.includes(child)) continue;
      if (keep.has(child)) prune(child);
      else child.remove();
    }
  };
  if (copy.body) prune(copy.body);
  for (const el of Array.from(copy.querySelectorAll('script, style'))) el.remove();
  const walker = copy.createTreeWalker(copy, 128 /* NodeFilter.SHOW_COMMENT */);
  const comments: Node[] = [];
  for (let c = walker.nextNode(); c; c = walker.nextNode()) comments.push(c);
  for (const c of comments) c.parentNode?.removeChild(c);
  return `<!DOCTYPE html>\n${copy.documentElement.outerHTML}`;
}
