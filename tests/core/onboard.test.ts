import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { marcell } from '../../src/adapters/marcell';
import {
  buildOnboardResult,
  deliveryLinkOf,
  detectPlatform,
  fallbackQueries,
  fixtureCards,
  hintsFromFile,
  ONBOARD_FALLBACKS,
  ONBOARD_QUERIES,
  type OnboardPage,
  parseHints,
  sameResultList,
  proposeShipping,
  searchTemplateFor,
  searchTemplateFromForm,
  trimResultsPage,
  usableSearchTemplate,
} from '../../src/core/onboard';
import { adapterFromRecipe, readCards } from '../../src/core/recipeAdapter';
import { sanitizeShipping } from '../../src/shared/shipping';
import { sanitizeSupported } from '../../src/core/recipeStore';
import { NONSENSE_QUERY as NONSENSE } from '../../src/core/teachChecks';

const TODAY = '2026-12-10';
const FX = 'tests/fixtures';

const parse = (html: string, url: string): Document => new JSDOM(html, { url }).window.document;
const page = (body: string, url = 'https://x.pl/'): Document => parse(`<!doctype html><html><body>${body}</body></html>`, url);

// ---------------------------------------------------------------------------------------------------------------
// Platform and search address

describe('detectPlatform', () => {
  it.each([
    ['idosell', '<footer><a href="https://www.idosell.com/pl/">Sklep internetowy IdoSell</a></footer>'],
    ['prestashop', '<script>var prestashop = {"currency":{"iso_code":"PLN"}};</script>'],
    ['shopgold', '<meta name="generator" content="ShopGold">'],
    ['woocommerce', '<body class="home woocommerce-page woocommerce-js">'],
    ['shoper', '<footer>Sklep internetowy <a href="https://www.shoper.pl/">Shoper</a></footer>'],
    ['unknown', '<html><body><h1>Hurtownia</h1></body></html>'],
  ] as const)('recognises %s', (platform, html) => {
    expect(detectPlatform(html)).toBe(platform);
  });

  it('recognises the saved Mar-Cell page as PrestaShop', () => {
    expect(detectPlatform(readFileSync(`${FX}/marcell/lcd-iphone-13.html`, 'utf8'))).toBe('prestashop');
  });
});

describe('searchTemplateFor', () => {
  it.each([
    ['idosell', 'https://x.pl/search.php?text={query}'],
    ['prestashop', 'https://x.pl/szukaj?controller=search&s={query}'],
    ['shopgold', 'https://x.pl/szukaj.html/szukaj={query}/fraza=nie/opis=nie'],
    ['woocommerce', 'https://x.pl/?s={query}&post_type=product'],
  ] as const)('%s', (platform, template) => {
    expect(searchTemplateFor(platform, 'https://x.pl')).toBe(template);
  });

  it('searches ShopGold by words, the query in the path with %20 for spaces (as a recipe sends it)', () => {
    const template = searchTemplateFor('shopgold', 'https://x.pl')!;
    const recipe = { ...run(pagesOf({ pl: [LCD, BATTERIES], en: [LCD, BATTERIES] })).recipe!, homeUrl: 'https://x.pl/', loginUrl: 'https://x.pl/', search: { kind: 'url' as const, template } };
    expect(adapterFromRecipe(recipe).startSearch('wyświetlacz iphone 13')).toEqual({
      kind: 'url',
      url: 'https://x.pl/szukaj.html/szukaj=wy%C5%9Bwietlacz%20iphone%2013/fraza=nie/opis=nie',
    });
  });

  it('ignores a trailing slash or path of the origin', () => {
    expect(searchTemplateFor('idosell', 'https://x.pl/')).toBe('https://x.pl/search.php?text={query}');
  });

  it('has no address for Shoper (its search address is not known) nor for an unknown platform', () => {
    expect(searchTemplateFor('shoper', 'https://x.pl')).toBeNull();
    expect(searchTemplateFor('unknown', 'https://x.pl')).toBeNull();
  });
});

describe('searchTemplateFromForm', () => {
  const PAGE = 'https://sklep.pl/kategoria/lcd';

  it('builds the address of a GET search form, hidden fields included, the query in place of the typed text', () => {
    const doc = parse(readFileSync(`${FX}/onboard/search-form.html`, 'utf8'), PAGE);
    expect(searchTemplateFromForm(doc, PAGE)).toBe('https://sklep.pl/szukaj?controller=search&s={query}');
  });

  it('refuses a form with a password field', () => {
    const doc = page('<form action="/szukaj"><input type="search" name="q"><input type="password" name="p"></form>', PAGE);
    expect(searchTemplateFromForm(doc, PAGE)).toBeNull();
  });

  it('refuses a POST form', () => {
    const doc = page('<form action="/szukaj" method="post"><input type="search" name="q"></form>', PAGE);
    expect(searchTemplateFromForm(doc, PAGE)).toBeNull();
  });

  it('refuses a form sending the search to another site', () => {
    const doc = page('<form action="https://inna.pl/szukaj"><input type="search" name="q"></form>', PAGE);
    expect(searchTemplateFromForm(doc, PAGE)).toBeNull();
  });

  it('is null on a page without a form', () => {
    expect(searchTemplateFromForm(page('<p>Witamy</p>', PAGE), PAGE)).toBeNull();
  });

  it('prefers the search form to a newsletter form before it', () => {
    const doc = page('<form action="/newsletter"><input type="text" name="email"></form><form action="/szukaj"><input type="text" name="q"></form>', PAGE);
    expect(searchTemplateFromForm(doc, PAGE)).toBe('https://sklep.pl/szukaj?q={query}');
  });

  it('is null when no form on the page looks like a search form (a newsletter form is not one)', () => {
    const doc = page('<form action="/newsletter"><input type="text" name="email"></form>', PAGE);
    expect(searchTemplateFromForm(doc, PAGE)).toBeNull();
  });

  it('takes a text field without a type and a form without an action', () => {
    const doc = page('<form role="search"><input name="q"></form>', PAGE);
    expect(searchTemplateFromForm(doc, PAGE)).toBe('https://sklep.pl/kategoria/lcd?q={query}');
  });

  it('prefers the form whose address searches to an earlier one only named so (4gsm.pl: a product-ID box)', () => {
    const home = 'https://www.4gsm.pl/';
    const doc = parse(readFileSync(`${FX}/onboard/search-form-4gsm.html`, 'utf8'), home);
    expect(searchTemplateFromForm(doc, home)).toBe('https://www.4gsm.pl/pl/search?text={query}');
  });

  it('takes a form whose query field is named as a search (fixshop)', () => {
    const home = 'https://www.fixshop.eu/';
    const doc = parse(readFileSync(`${FX}/onboard/search-form-fixshop.html`, 'utf8'), home);
    expect(searchTemplateFromForm(doc, home)).toBe('https://www.fixshop.eu/catalog/?search={query}');
  });

  it('gives no address for a search form with fields that may not be saved (mgpoint.pl: d, szukajOpis)', () => {
    const home = 'https://mgpoint.pl/';
    const doc = parse(readFileSync(`${FX}/onboard/search-form-mgpoint.html`, 'utf8'), home);
    expect(searchTemplateFromForm(doc, home)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Results pages

const HOME = 'https://mar-cell.pl/';
const SEARCH = 'https://mar-cell.pl/szukaj?controller=search&s={query}';
const resultUrl = (q: string): string => SEARCH.replace('{query}', encodeURIComponent(q));
const MARCELL_HTML = readFileSync(`${FX}/marcell/lcd-iphone-13.html`, 'utf8');
const MARCELL_EMPTY = { doc: parse(readFileSync(`${FX}/marcell/empty.html`, 'utf8'), resultUrl('qzxv7jwk3')), url: resultUrl('qzxv7jwk3') };

/** The saved Mar-Cell results page, changed by `edit` (a second page of the same store is derived this way). */
function marcellPage(edit: (doc: Document) => void = () => {}): Document {
  const doc = parse(MARCELL_HTML, HOME);
  edit(doc);
  return doc;
}

/** The same store answering "bateria samsung a52": the saved page with every product renamed. */
const asBatteries = (doc: Document): void => {
  doc.querySelectorAll('#js-product-list article.product-miniature .product-title a').forEach((a, i) => {
    a.textContent = `BATERIA SAMSUNG GALAXY A52 EB-BA525ABY ${i + 1}`;
  });
};
/** Products that have nothing to do with the query (a store showing bestsellers for words it does not know). */
const asCases = (doc: Document): void => {
  doc.querySelectorAll('#js-product-list article.product-miniature .product-title a').forEach((a, i) => {
    a.textContent = `ETUI SILIKONOWE CLEAR ${i + 1}`;
  });
};
const keepCards = (n: number) => (doc: Document): void => {
  [...doc.querySelectorAll('#js-product-list article.product-miniature')].slice(n).forEach((c) => c.remove());
};
/** Every "netto"/"brutto" word removed: the prices carry no VAT label. */
const unlabelled = (doc: Document): void => {
  const walker = doc.createTreeWalker(doc.body, 4 /* NodeFilter.SHOW_TEXT */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) n.nodeValue = (n.nodeValue ?? '').replace(/netto|brutto/gi, '');
};

const LCD = marcellPage();
const BATTERIES = marcellPage(asBatteries);

const pagesOf = (docs: { pl: [Document, Document]; en: [Document, Document] }): OnboardPage[] =>
  ONBOARD_QUERIES.map(({ query, lang }) => {
    const i = ONBOARD_QUERIES.filter((q) => q.lang === lang).findIndex((q) => q.query === query);
    return { query, lang, doc: docs[lang][i]!, url: resultUrl(query) };
  });

const run = (pages: OnboardPage[], emptyPage = MARCELL_EMPTY) =>
  buildOnboardResult({ homeUrl: HOME, name: 'Mar-Cell', searchTemplate: SEARCH, pages, emptyPage, today: TODAY });

const isSelector = (s: string): boolean => {
  try {
    LCD.querySelector(s);
    return true;
  } catch {
    return false;
  }
};

describe('ONBOARD_QUERIES', () => {
  it('asks two Polish and two English phrases', () => {
    expect(ONBOARD_QUERIES).toEqual([
      { query: 'wyświetlacz iphone 13', lang: 'pl' },
      { query: 'bateria samsung a52', lang: 'pl' },
      { query: 'lcd iphone 13', lang: 'en' },
      { query: 'battery samsung a52', lang: 'en' },
    ]);
  });
});

describe('buildOnboardResult', () => {
  const ok = run(pagesOf({ pl: [LCD, BATTERIES], en: [LCD, BATTERIES] }));

  it('builds a recipe reading as many cards as the built-in adapter', () => {
    expect(ok.problems).toEqual([]);
    expect(ok.recipe).not.toBeNull();
    const r = ok.recipe!;
    expect(readCards(LCD, HOME, r).products).toHaveLength(marcell.extract(LCD, HOME).length);
    expect(r).toMatchObject({
      version: 1,
      id: 'u-mar-cell-pl',
      name: 'Mar-Cell',
      homeUrl: HOME,
      loginUrl: HOME,
      taughtAt: TODAY,
      currency: 'PLN',
      vatMode: 'brutto',
      search: { kind: 'url', template: SEARCH },
      login: { mode: 'none' },
      queryLang: 'both',
    });
    expect(r.priceRate).toBeGreaterThanOrEqual(0.8);
    expect(r.empty).toHaveProperty('selector');
  });

  it('reads the prices the built-in adapter reads, and its out-of-stock products', () => {
    const mine = readCards(LCD, HOME, ok.recipe!).products;
    const theirs = marcell.extract(LCD, HOME);
    expect(mine.map((p) => p.price.amount)).toEqual(theirs.map((p) => p.price.amount));
    expect(mine.map((p) => p.inStock === false)).toEqual(theirs.map((p) => p.inStock === false));
  });

  it('counts the cards marked out of stock as the built-in adapter does', () => {
    const theirs = marcell.extract(LCD, HOME);
    expect(ok.recipe?.fields.availability?.whenAbsent).toBe('in-stock');
    expect(ok.outOfStock).toEqual({ marked: theirs.filter((p) => p.inStock === false).length, total: theirs.length });
    expect(ok.outOfStock!.marked).toBeGreaterThan(0);
  });

  it('has no out-of-stock count when the reading has no out-of-stock badge', () => {
    // Mar-Cell marks an unavailable product twice: the "brak" label and the "Powiadom mnie o dostępności" button.
    const removeBadges = (doc: Document): void => doc.querySelectorAll('.brak, .mailalert_link').forEach((b) => b.remove());
    const noBadge = marcellPage(removeBadges);
    const noBadgeBatteries = marcellPage((doc) => {
      removeBadges(doc);
      asBatteries(doc);
    });
    const r = run(pagesOf({ pl: [noBadge, noBadgeBatteries], en: [noBadge, noBadgeBatteries] }));
    expect(r.recipe).not.toBeNull();
    expect(r.recipe!.fields.availability?.whenAbsent).toBeUndefined();
    expect(r.outOfStock).toBeNull();
  });

  it('builds a recipe the supported-store check accepts', () => {
    expect(sanitizeSupported([ok.recipe], isSelector)).toEqual([ok.recipe]);
  });

  it('reports the first three products and the cards of each query', () => {
    expect(ok.sample).toHaveLength(3);
    expect(ok.sample[0]).toEqual({ title: 'LCD IPHONE 13 2021 BLACK HARD OLED', price: 'cena brutto: 179,00 zł', availability: 'dostępny' });
    expect(ok.cardsPerQuery).toEqual({
      'wyświetlacz iphone 13': 27,
      'bateria samsung a52': 27,
      'lcd iphone 13': 27,
      'battery samsung a52': 27,
    });
    expect(ok.queryLang).toBe('both');
  });

  it('takes the one language whose phrases bring matching products', () => {
    const cases = marcellPage(asCases);
    const r = run(pagesOf({ pl: [cases, cases], en: [LCD, BATTERIES] }));
    expect(r.queryLang).toBe('en');
    expect(r.recipe?.queryLang).toBe('en');
    expect(r.problems).toEqual([]);
  });

  it('is no-cards when no language brings matching products', () => {
    const cases = marcellPage(asCases);
    const r = run(pagesOf({ pl: [cases, cases], en: [cases, cases] }));
    expect(r.queryLang).toBeNull();
    expect(r.problems).toContain('no-cards');
    expect(r.recipe).toBeNull();
  });

  it('is no-cards when no page has three cards', () => {
    const empty = MARCELL_EMPTY.doc;
    const r = run(pagesOf({ pl: [empty, empty], en: [empty, empty] }));
    expect(r.problems).toContain('no-cards');
    expect(r.recipe).toBeNull();
  });

  it('stops at a bot check', () => {
    const challenge = page('<form id="challenge-form" action="/cdn-cgi"></form>', resultUrl('x'));
    const r = run(pagesOf({ pl: [LCD, BATTERIES], en: [challenge, BATTERIES] }));
    expect(r.problems).toEqual(['challenge']);
    expect(r.recipe).toBeNull();
  });

  it('stops when a results page is on another host', () => {
    const pages = pagesOf({ pl: [LCD, BATTERIES], en: [LCD, BATTERIES] });
    pages[1] = { ...pages[1]!, url: 'https://inna-hurtownia.pl/szukaj?s=bateria' };
    const r = run(pages);
    expect(r.problems).toEqual(['other-host']);
    expect(r.recipe).toBeNull();
  });

  it('does not count www. as another host', () => {
    const pages = pagesOf({ pl: [LCD, BATTERIES], en: [LCD, BATTERIES] }).map((p) => ({ ...p, url: p.url.replace('://', '://www.') }));
    expect(run(pages).problems).toEqual([]);
  });

  it('is no-search without a usable search address', () => {
    const pages = pagesOf({ pl: [LCD, BATTERIES], en: [LCD, BATTERIES] });
    for (const searchTemplate of ['', 'https://mar-cell.pl/szukaj', 'https://inna.pl/?q={query}']) {
      const r = buildOnboardResult({ homeUrl: HOME, name: 'Mar-Cell', searchTemplate, pages, emptyPage: MARCELL_EMPTY, today: TODAY });
      expect(r.problems).toEqual(['no-search']);
      expect(r.recipe).toBeNull();
    }
  });

  it('accepts a short second list of the language, checking the reading on another page with three cards', () => {
    // parts-store.pl: 20 displays, but only 2 A52 batteries; the English battery phrase finds nothing.
    const twoBatteries = marcellPage((doc) => {
      asBatteries(doc);
      keepCards(2)(doc);
    });
    const r = run(pagesOf({ pl: [LCD, twoBatteries], en: [LCD, MARCELL_EMPTY.doc] }));
    expect(r.problems).toEqual([]);
    expect(r.queryLang).toBe('pl');
    expect(r.recipe?.queryLang).toBe('pl');
    expect(r.cardsPerQuery['bateria samsung a52']).toBe(2);
  });

  it('does not take a language one of whose phrases reads no card', () => {
    const r = run(pagesOf({ pl: [LCD, MARCELL_EMPTY.doc], en: [LCD, BATTERIES] }));
    expect(r.queryLang).toBe('en');
    expect(r.problems).toEqual([]);
  });

  it('does not take a language none of whose phrases reads three cards', () => {
    const two = marcellPage(keepCards(2));
    const r = run(pagesOf({ pl: [LCD, BATTERIES], en: [two, two] }));
    expect(r.queryLang).toBe('pl');
  });

  it('takes a language whose phrases find the products asked for among others the search brings (techpolis.pl)', () => {
    // The store lists every display of every iPhone, alphabetically, for "wyświetlacz iphone 13" (1 of the first 8
    // is an iPhone 13 one) and three Samsung batteries for "bateria samsung a52" (1 is the A52's).
    const home = 'https://www.techpolis.pl/';
    const template = 'https://www.techpolis.pl/szukaj.html/szukaj={query}/fraza=nie/opis=nie';
    const at = (q: string): string => template.replace('{query}', encodeURIComponent(q));
    const saved = (file: string, q: string): Document => parse(readFileSync(`${FX}/onboard/${file}`, 'utf8'), at(q));
    const nothing = (q: string): Document => page('<p class="brak">Brak produktów</p>', at(q));
    const docs: Record<string, Document> = {
      'wyświetlacz iphone 13': saved('techpolis-wyswietlacz-iphone-13.html', 'wyświetlacz iphone 13'),
      'bateria samsung a52': saved('techpolis-bateria-samsung-a52.html', 'bateria samsung a52'),
      'lcd iphone 13': nothing('lcd iphone 13'),
      'battery samsung a52': nothing('battery samsung a52'),
    };
    const pages = ONBOARD_QUERIES.map(({ query, lang }) => ({ query, lang, doc: docs[query]!, url: at(query) }));
    const r = buildOnboardResult({ homeUrl: home, name: 'techpolis.pl', searchTemplate: template, pages, emptyPage: { doc: nothing(NONSENSE), url: at(NONSENSE) }, today: TODAY });
    expect(r.cardsPerQuery).toEqual({ 'wyświetlacz iphone 13': 8, 'bateria samsung a52': 3, 'lcd iphone 13': 0, 'battery samsung a52': 0 });
    expect(r.queryLang).toBe('pl');
    expect(r.problems).toEqual([]);
    expect(r.recipe?.queryLang).toBe('pl');
  });

  it('does not take a language whose phrases bring the same list (a page that does not search)', () => {
    // A bestseller list shown for any words, with one display and one battery that happen to match.
    const bestsellers = marcellPage((doc) => {
      doc.querySelectorAll('#js-product-list article.product-miniature .product-title a').forEach((a, i) => {
        a.textContent = i === 0 ? 'LCD IPHONE 13 BLACK' : i === 1 ? 'BATERIA SAMSUNG GALAXY A52' : `ETUI SILIKONOWE CLEAR ${i + 1}`;
      });
    });
    const r = run(pagesOf({ pl: [bestsellers, bestsellers], en: [bestsellers, bestsellers] }));
    expect(r.queryLang).toBeNull();
    expect(r.problems).toContain('no-cards');
    expect(r.recipe).toBeNull();
  });

  it('does not take a language whose phrases bring the same cards in another order', () => {
    const bestsellers = (order: 'up' | 'down') => marcellPage((doc) => {
      const titles = [...doc.querySelectorAll('#js-product-list article.product-miniature .product-title a')];
      titles.forEach((a, i) => {
        a.textContent = i === 0 ? 'LCD IPHONE 13 BLACK' : i === 1 ? 'BATERIA SAMSUNG GALAXY A52' : `ETUI SILIKONOWE CLEAR ${i + 1}`;
      });
      if (order === 'down') {
        const list = doc.querySelector('#js-product-list .products')!;
        [...list.children].reverse().forEach((c) => list.appendChild(c));
      }
    });
    const r = run(pagesOf({ pl: [bestsellers('up'), bestsellers('down')], en: [bestsellers('up'), bestsellers('down')] }));
    expect(r.queryLang).toBeNull();
    expect(r.problems).toContain('no-cards');
  });

  it('is too-few when no page but the first reads three cards', () => {
    const two = marcellPage(keepCards(2));
    const r = run(pagesOf({ pl: [LCD, two], en: [two, two] }));
    expect(r.problems).toContain('too-few');
    expect(r.recipe).toBeNull();
  });

  it('is runs-differ when the second page has cards the first page’s reading does not find', () => {
    // The second page draws its cards differently (another class): the same products, read by no selector of the first.
    const other = marcellPage((doc) => {
      asBatteries(doc);
      doc.querySelectorAll('article.product-miniature').forEach((c) => c.classList.remove('js-product-miniature'));
    });
    const r = run(pagesOf({ pl: [LCD, other], en: [LCD, BATTERIES] }));
    expect(r.problems).toContain('runs-differ');
    expect(r.recipe).toBeNull();
  });

  it('is vat-unknown when the prices carry no VAT label', () => {
    const plain = marcellPage(unlabelled);
    const plainBatteries = marcellPage((d) => {
      unlabelled(d);
      asBatteries(d);
    });
    const r = run(pagesOf({ pl: [plain, plainBatteries], en: [plain, plainBatteries] }));
    expect(r.problems).toEqual(['vat-unknown']);
    expect(r.recipe).toBeNull();
    expect(r.vatFromHint).toBe(false);
  });

  const withHint = (pages: OnboardPage[], vat: 'netto' | 'brutto') =>
    buildOnboardResult({ homeUrl: HOME, name: 'Mar-Cell', searchTemplate: SEARCH, pages, emptyPage: MARCELL_EMPTY, today: TODAY, hint: { vat } });

  it('takes the VAT of a hint when the prices carry no label', () => {
    const plain = marcellPage(unlabelled);
    const plainBatteries = marcellPage((d) => {
      unlabelled(d);
      asBatteries(d);
    });
    const r = withHint(pagesOf({ pl: [plain, plainBatteries], en: [plain, plainBatteries] }), 'netto');
    expect(r.problems).toEqual([]);
    expect(r.vatFromHint).toBe(true);
    expect(r.recipe?.vatMode).toBe('netto');
    expect(readCards(plain, HOME, r.recipe!).products[0]?.price.vatMode).toBe('netto');
  });

  it('keeps the label of the page when a hint agrees with it, without saying the hint was used', () => {
    const r = withHint(pagesOf({ pl: [LCD, BATTERIES], en: [LCD, BATTERIES] }), 'brutto');
    expect(r.problems).toEqual([]);
    expect(r.vatFromHint).toBe(false);
    expect(r.recipe?.vatMode).toBe('brutto');
  });

  it('is vat-hint-conflict, with no recipe, when a hint contradicts the label of the page', () => {
    const r = withHint(pagesOf({ pl: [LCD, BATTERIES], en: [LCD, BATTERIES] }), 'netto');
    expect(r.problems).toEqual(['vat-hint-conflict']);
    expect(r.vatFromHint).toBe(false);
    expect(r.recipe).toBeNull();
  });

  it('builds the recipe without a sure empty sign, and says so', () => {
    const r = run(pagesOf({ pl: [LCD, BATTERIES], en: [LCD, BATTERIES] }), { doc: LCD, url: resultUrl('qzxv7jwk3') });
    expect(r.problems).toEqual(['no-empty-sign']);
    expect(r.recipe?.empty).toEqual({ unsure: true });
  });
});

describe('sameResultList', () => {
  const cards = (names: string[]) => names.map((n) => ({ url: `https://x.pl/${n}`, title: `Produkt ${n}` }));
  const ten = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];

  it('takes the same cards in another order for the same list', () => {
    expect(sameResultList(cards(ten), cards([...ten].reverse()))).toBe(true);
  });

  it('takes a list with one card of ten swapped out (a rotating banner item) for the same list', () => {
    expect(sameResultList(cards(ten), cards([...ten.slice(0, 9), 'z']))).toBe(true);
  });

  it('measures against the smaller list', () => {
    expect(sameResultList(cards(['a', 'b', 'c', 'd', 'e']), cards(ten))).toBe(true);
  });

  it('tells genuinely different lists apart', () => {
    expect(sameResultList(cards(ten), cards(['k', 'l', 'm', 'n', 'o', 'p', 'q', 'r', 'a', 'b']))).toBe(false);
    expect(sameResultList(cards(['a', 'b', 'c']), cards(['a', 'x', 'y']))).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Fallback phrases

/** The store answering "bateria iphone 11": the saved page with every product renamed. */
const asIphoneBatteries = (doc: Document): void => {
  doc.querySelectorAll('#js-product-list article.product-miniature .product-title a').forEach((a, i) => {
    a.textContent = `BATERIA APPLE IPHONE 11 3110MAH ${i + 1}`;
  });
};

describe('ONBOARD_FALLBACKS', () => {
  it('has one battery phrase per language', () => {
    expect(ONBOARD_FALLBACKS).toEqual([
      { query: 'bateria iphone 11', lang: 'pl' },
      { query: 'battery iphone 11', lang: 'en' },
    ]);
  });
});

describe('fallbackQueries', () => {
  const cases = marcellPage(asCases);
  const fallbacks = (pages: OnboardPage[]) => fallbackQueries({ homeUrl: HOME, pages });

  it('asks for no fallback when both phrases of each language find what they ask', () => {
    expect(fallbacks(pagesOf({ pl: [LCD, BATTERIES], en: [LCD, BATTERIES] }))).toEqual([]);
  });

  it('asks for a language’s fallback when its first phrase reads three cards and its second finds nothing asked', () => {
    expect(fallbacks(pagesOf({ pl: [LCD, cases], en: [LCD, BATTERIES] }))).toEqual([{ query: 'bateria iphone 11', lang: 'pl' }]);
    expect(fallbacks(pagesOf({ pl: [LCD, MARCELL_EMPTY.doc], en: [LCD, MARCELL_EMPTY.doc] }))).toEqual([...ONBOARD_FALLBACKS]);
  });

  it('asks for no fallback of a language whose first phrase reads fewer than three cards', () => {
    const two = marcellPage(keepCards(2));
    expect(fallbacks(pagesOf({ pl: [LCD, cases], en: [two, cases] }))).toEqual([{ query: 'bateria iphone 11', lang: 'pl' }]);
  });

  it('asks for nothing after a bot check or a page on another host', () => {
    const challenge = page('<form id="challenge-form" action="/cdn-cgi"></form>', resultUrl('x'));
    expect(fallbacks(pagesOf({ pl: [LCD, cases], en: [challenge, cases] }))).toEqual([]);
    const pages = pagesOf({ pl: [LCD, cases], en: [LCD, cases] });
    pages[2] = { ...pages[2]!, url: 'https://inna.pl/?q=lcd' };
    expect(fallbacks(pages)).toEqual([]);
  });

  it('asks for nothing when no page has cards', () => {
    const empty = MARCELL_EMPTY.doc;
    expect(fallbacks(pagesOf({ pl: [empty, empty], en: [empty, empty] }))).toEqual([]);
  });

  it('asks for no fallback of a language whose first phrase finds nothing asked (the language fails anyway)', () => {
    expect(fallbacks(pagesOf({ pl: [cases, cases], en: [LCD, cases] }))).toEqual([{ query: 'battery iphone 11', lang: 'en' }]);
  });
});

describe('buildOnboardResult with a fallback phrase', () => {
  const cases = marcellPage(asCases);
  const IPHONE_BATTERIES = marcellPage(asIphoneBatteries);
  const fallbackPage = (doc: Document, lang: 'pl' | 'en' = 'pl'): OnboardPage => {
    const { query } = ONBOARD_FALLBACKS.find((f) => f.lang === lang)!;
    return { query, lang, doc, url: resultUrl(query), fallback: true };
  };

  it('takes the language when the fallback phrase finds what it asks in place of the second phrase', () => {
    const r = run([...pagesOf({ pl: [LCD, cases], en: [cases, cases] }), fallbackPage(IPHONE_BATTERIES)]);
    expect(r.problems).toEqual([]);
    expect(r.queryLang).toBe('pl');
    expect(r.recipe?.queryLang).toBe('pl');
    expect(r.fallbacks).toEqual([{ query: 'bateria iphone 11', replaced: 'bateria samsung a52' }]);
    expect(r.cardsPerQuery).toEqual({
      'wyświetlacz iphone 13': 27,
      'bateria samsung a52': 27,
      'lcd iphone 13': 27,
      'battery samsung a52': 27,
      'bateria iphone 11': 27,
    });
  });

  it('takes the fallback page, not the replaced one, as the language’s second reading', () => {
    // The replaced page has two cards; the fallback page reads three: the language and both readings hold.
    const twoCases = marcellPage((doc) => {
      asCases(doc);
      keepCards(2)(doc);
    });
    const r = run([...pagesOf({ pl: [LCD, twoCases], en: [MARCELL_EMPTY.doc, MARCELL_EMPTY.doc] }), fallbackPage(IPHONE_BATTERIES)]);
    expect(r.problems).toEqual([]);
    expect(r.queryLang).toBe('pl');
  });

  it('does not take the language when the fallback phrase finds nothing asked either', () => {
    const r = run([...pagesOf({ pl: [LCD, cases], en: [cases, cases] }), fallbackPage(cases)]);
    expect(r.queryLang).toBeNull();
    expect(r.problems).toContain('no-cards');
    expect(r.recipe).toBeNull();
  });

  it('does not take the language when the fallback page brings the first phrase’s list', () => {
    const bestsellers = marcellPage((doc) => {
      doc.querySelectorAll('#js-product-list article.product-miniature .product-title a').forEach((a, i) => {
        a.textContent = i === 0 ? 'LCD IPHONE 13 BLACK' : i === 1 ? 'BATERIA APPLE IPHONE 11' : `ETUI SILIKONOWE CLEAR ${i + 1}`;
      });
    });
    const r = run([...pagesOf({ pl: [bestsellers, cases], en: [cases, cases] }), fallbackPage(bestsellers)]);
    expect(r.queryLang).toBeNull();
    expect(r.problems).toContain('no-cards');
  });

  it('says no fallback was used when none was loaded', () => {
    expect(run(pagesOf({ pl: [LCD, BATTERIES], en: [LCD, BATTERIES] })).fallbacks).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Hints

describe('hintsFromFile', () => {
  it('reads no hints without the file', () => {
    expect(hintsFromFile(null)).toEqual({ hints: {} });
  });

  it('reads the hints of a valid file', () => {
    expect(hintsFromFile('{"www.a.pl": {"vat": "brutto", "note": "regulamin"}}')).toEqual({ hints: { 'a.pl': { vat: 'brutto', note: 'regulamin' } } });
  });

  it.each([
    ['not JSON', '{"a.pl": ', /JSON/],
    ['not an object', '[]', /obiektem/],
    ['with a rejected entry', '{"a.pl": {"vat": "brutto", "note": "x"}, "b.pl": {"vat": "brutto"}}', /b\.pl/],
    ['with a host given twice (www. and without)', '{"www.a.pl": {"vat": "brutto", "note": "x"}, "a.pl": {"vat": "netto", "note": "y"}}', /a\.pl/],
  ])('stops on a file %s, naming the reason', (_, text, message) => {
    const r = hintsFromFile(text);
    expect(r).not.toHaveProperty('hints');
    expect((r as { stop: string }).stop).toMatch(message);
  });
});

describe('parseHints', () => {
  it('rejects a host given twice once www. is left out', () => {
    const { rejected } = parseHints({ 'www.a.pl': { vat: 'brutto', note: 'x' }, 'A.pl': { vat: 'netto', note: 'y' } });
    expect(rejected).toEqual(['A.pl']);
  });

  it('reads hints by host, www. left out', () => {
    const { hints, rejected } = parseHints({
      'www.sklep.pl': { search: 'https://sklep.pl/szukaj?q={query}', note: 'formularz na stronie głównej' },
      'inny.pl': { vat: 'netto', note: 'koszyk: „ceny netto”' },
    });
    expect(hints).toEqual({
      'sklep.pl': { search: 'https://sklep.pl/szukaj?q={query}', note: 'formularz na stronie głównej' },
      'inny.pl': { vat: 'netto', note: 'koszyk: „ceny netto”' },
    });
    expect(rejected).toEqual([]);
  });

  it.each([
    ['without a note', { search: 'https://a.pl/?q={query}' }],
    ['with an empty note', { vat: 'brutto', note: '  ' }],
    ['with an unknown VAT', { vat: 'gross', note: 'x' }],
    ['with a search that is not text', { search: 5, note: 'x' }],
    ['with a misspelt key', { serach: 'https://a.pl/?q={query}', note: 'x' }],
    ['that is not an object', 'netto'],
  ])('rejects a hint %s, naming its host', (_, entry) => {
    expect(parseHints({ 'a.pl': entry })).toEqual({ hints: {}, rejected: ['a.pl'] });
  });

  it('reads nothing from a file that is not an object of hints', () => {
    expect(parseHints([])).toEqual({ hints: {}, rejected: ['(plik)'] });
    expect(parseHints({})).toEqual({ hints: {}, rejected: [] });
  });
});

describe('usableSearchTemplate', () => {
  it.each([
    ['https://sklep.pl/szukaj?q={query}', true],
    ['https://www.sklep.pl/szukaj?q={query}', true],
    ['http://sklep.pl/szukaj?q={query}', false],
    ['https://inny.pl/szukaj?q={query}', false],
    ['https://sklep.pl/szukaj/{query}?url={query}', false],
    ['https://sklep.pl/szukaj', false],
  ])('%s → %s', (template, ok) => {
    expect(usableSearchTemplate('https://sklep.pl/', template)).toBe(ok);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Delivery page

describe('deliveryLinkOf', () => {
  it.each([
    // "Power Delivery" (USB-C charging) names a category and products, not the delivery terms.
    ['gsm-club', 'https://gsm-club.pl/', 'https://gsm-club.pl/content/6-wysylka-i-zwroty'],
    ['gsm-hurt', 'https://gsm-hurt.pl/', 'https://gsm-hurt.pl/content/1-dostawa'],
    // A banner whose long text says "Natychmiastowa wysyłka!" leads to a category.
    ['telesalon', 'https://telesalon.pl/', 'https://telesalon.pl/pol-delivery.html'],
    ['a-parts', 'https://a-parts.shop/', 'https://a-parts.shop/dostawa'],
    // "Adresy dostaw" is the customer's address book; the delivery-cost page also says so in its address.
    ['ishoptor', 'https://ishoptor.pl/', 'https://ishoptor.pl/koszty-dostawy,p5.html'],
    // "dostawcami" are (cookie) vendors.
    ['m9parts', 'https://m9parts.pl/', 'https://m9parts.pl/dostawy/'],
    // Anchors on the home page itself are not a delivery page.
    ['parts4phones', 'https://parts4phones.eu/', 'https://parts4phones.eu/index.php?id_cms=1&controller=cms'],
  ])('picks the delivery terms of %s', (name, home, expected) => {
    const doc = parse(readFileSync(`${FX}/onboard/delivery-links-${name}.html`, 'utf8'), home);
    expect(deliveryLinkOf(doc, home)).toBe(expected);
  });

  it('does not take an anchor of the loaded page when the home page loaded under another address (parts4phones.eu/index.php)', () => {
    const doc = parse(readFileSync(`${FX}/onboard/delivery-links-parts4phones.html`, 'utf8'), 'https://parts4phones.eu/index.php');
    expect(deliveryLinkOf(doc, 'https://parts4phones.eu/')).toBe('https://parts4phones.eu/index.php?id_cms=1&controller=cms');
  });

  it('takes no link to another host nor a plain http one', () => {
    const doc = page('<a href="https://inna.pl/dostawa">Dostawa</a><a href="http://x.pl/wysylka">Wysyłka</a>', 'https://x.pl/');
    expect(deliveryLinkOf(doc, 'https://x.pl/')).toBeNull();
  });
});

describe('trimResultsPage', () => {
  it('keeps the first n cards with their ancestors, and no scripts, styles or comments', () => {
    const card = '#js-product-list article.product-miniature';
    const html = trimResultsPage(LCD, card, 3);
    const doc = parse(html, HOME);
    expect(doc.querySelectorAll(card)).toHaveLength(3);
    expect(doc.querySelectorAll('script, style')).toHaveLength(0);
    expect(html).not.toContain('<!--');
    expect(marcell.extract(doc, HOME).map((p) => p.title)).toEqual(marcell.extract(LCD, HOME).slice(0, 3).map((p) => p.title));
    expect(html.length).toBeLessThan(MARCELL_HTML.length / 5);
    // The page it was cut from stays whole.
    expect(LCD.querySelectorAll(card)).toHaveLength(27);
  });
});

describe('fixtureCards', () => {
  const reader = {
    id: 'u-x.pl', homeUrl: 'https://x.pl/', currency: 'PLN' as const, vatMode: 'brutto' as const, card: 'li.p',
    fields: {
      title: { selector: 'a' }, url: { selector: 'a', attr: 'href' }, price: { selector: '.c' },
      availability: { selector: '.brak', whenAbsent: 'in-stock' as const },
    },
  };
  const li = (i: number, out = false) => `<li class="p"><a href="/p${i}">Część ${i}</a><span class="c">${i} zł</span>${out ? '<b class="brak">Brak</b>' : ''}</li>`;
  const list = (outAt: number[], n = 8) => page(`<ul>${Array.from({ length: n }, (_, i) => li(i, outAt.includes(i))).join('')}</ul>`);

  it('keeps the first n cards when one of them is unavailable, or when no card is', () => {
    expect(fixtureCards(list([2]), 'https://x.pl/', reader, 5)).toEqual([0, 1, 2, 3, 4]);
    expect(fixtureCards(list([]), 'https://x.pl/', reader, 5)).toEqual([0, 1, 2, 3, 4]);
  });

  it('swaps the last of the first n for the first unavailable card further down, so the fixture pins that reading', () => {
    expect(fixtureCards(list([6, 7]), 'https://x.pl/', reader, 5)).toEqual([0, 1, 2, 3, 6]);
  });

  it('feeds trimResultsPage, which keeps exactly those cards in page order', () => {
    const doc = list([6]);
    const kept = parse(trimResultsPage(doc, 'li.p', fixtureCards(doc, 'https://x.pl/', reader, 5)), 'https://x.pl/');
    const run = readCards(kept, 'https://x.pl/', reader);
    expect(run.products.map((p) => [p.title, p.inStock])).toEqual([
      ['Część 0', true], ['Część 1', true], ['Część 2', true], ['Część 3', true], ['Część 6', false],
    ]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Shipping

const STORE = 'https://sklep.pl/';
const delivery = (name: string, url = `${STORE}dostawa`) => ({ doc: parse(readFileSync(`${FX}/onboard/delivery-${name}.html`, 'utf8'), url), url });

describe('proposeShipping', () => {
  it('reads the methods of a table, leaving out cash on delivery, pickup and abroad', () => {
    const p = proposeShipping([delivery('table')], TODAY);
    expect(p).toEqual({
      currency: 'PLN',
      vat: 'brutto',
      methods: [
        { label: 'Paczkomat InPost', cost: 12.99 },
        { label: 'Kurier DPD', cost: 16.5 },
      ],
      checkedAt: TODAY,
      sourceUrl: `${STORE}dostawa`,
    });
    expect(sanitizeShipping(p, STORE)).not.toBeNull();
  });

  it('reads a table row as one line when the source puts each cell on its own line (4repair.pl)', () => {
    expect(proposeShipping([delivery('cells-on-lines')], TODAY)).toEqual({
      currency: 'PLN',
      vat: 'brutto',
      freeFrom: 99,
      methods: [
        { label: 'Paczkomaty InPost 1-2 dni robocze', cost: 12 },
        { label: 'Kurier InPost 1-2 dni robocze', cost: 15 },
      ],
      checkedAt: TODAY,
      sourceUrl: `${STORE}dostawa`,
    });
  });

  it('reads a list and a reversed "free from" sentence, netto when the page says so', () => {
    expect(proposeShipping([delivery('list')], TODAY)).toEqual({
      currency: 'PLN',
      vat: 'netto',
      freeFrom: 300,
      methods: [
        { label: 'Orlen Paczka', cost: 9.5 },
        { label: 'Kurier GLS', cost: 14 },
      ],
      checkedAt: TODAY,
      sourceUrl: `${STORE}dostawa`,
    });
  });

  it('reads the threshold of a header sentence, with no methods and no guess for them', () => {
    expect(proposeShipping([delivery('header', STORE)], TODAY)).toEqual({
      currency: 'PLN',
      vat: 'brutto',
      freeFrom: 199,
      checkedAt: TODAY,
      sourceUrl: STORE,
    });
  });

  it('takes the threshold of the home page and the methods of the delivery page', () => {
    const p = proposeShipping([delivery('header', STORE), delivery('table')], TODAY);
    expect(p).toMatchObject({ freeFrom: 199, sourceUrl: `${STORE}dostawa` });
    expect(p.methods).toHaveLength(2);
  });

  it('prefers the threshold on the page with the methods', () => {
    expect(proposeShipping([delivery('header', STORE), delivery('list')], TODAY).freeFrom).toBe(300);
  });

  it.each([
    ['Od 250 zł darmowa dostawa!', 250],
    ['Darmowa dostawa od 1 000 zł', 1000],
    ['Darmowa wysyłka dla zamówień już od 150,50 zł', 150.5],
  ])('reads "%s"', (text, freeFrom) => {
    expect(proposeShipping([{ doc: page(`<p>${text}</p>`, STORE), url: STORE }], TODAY).freeFrom).toBe(freeFrom);
  });

  it('says nothing about a page without shipping terms', () => {
    const doc = page('<p>Kurier DPD dostarcza w 24h.</p><p>Kurier InPost od 9,99 zł</p><p>Torba kurierska 49 zł</p>', STORE);
    expect(proposeShipping([{ doc, url: STORE }], TODAY)).toEqual({});
  });

  it('takes netto from the header of the price column', () => {
    const p = proposeShipping([delivery('table-netto')], TODAY);
    expect(p).toMatchObject({ vat: 'netto', methods: [{ label: 'Paczkomat InPost', cost: 10 }, { label: 'Kurier DPD', cost: 14 }] });
    expect(sanitizeShipping(p, STORE)?.vat).toBe('netto');
  });

  it('takes netto from a page-wide "all prices are netto" line', () => {
    expect(proposeShipping([delivery('page-netto')], TODAY)).toMatchObject({ vat: 'netto', freeFrom: 400 });
  });

  it('gives no VAT when the page labels prices netto in one place and brutto in another', () => {
    const p = proposeShipping([delivery('conflict')], TODAY);
    expect(p.vat).toBeUndefined();
    expect(p.methods).toEqual([{ label: 'Kurier DPD', cost: 14 }]);
    expect(sanitizeShipping(p, STORE)).toBeNull();
  });

  it('prefers the label in the sentence of the amount to one elsewhere on the page', () => {
    const doc = page('<ul><li>Kurier DPD 15 zł brutto</li></ul><p>Ceny produktów podajemy netto.</p>', STORE);
    expect(proposeShipping([{ doc, url: STORE }], TODAY).vat).toBe('brutto');
  });

  it('does not take a label from a page that supplied nothing', () => {
    const home = page('<p>Ceny netto.</p>', STORE);
    expect(proposeShipping([{ doc: home, url: STORE }, delivery('table')], TODAY).vat).toBe('brutto');
  });

  it('gives no threshold when the page names two', () => {
    const doc = page('<p>Darmowa dostawa od 300 zł (kurier).</p><p>Darmowa dostawa od 150 zł (paczkomat).</p><p>Kurier DPD 15 zł</p>', STORE);
    const p = proposeShipping([{ doc, url: STORE }], TODAY);
    expect(p.freeFrom).toBeUndefined();
    expect(p.methods).toEqual([{ label: 'Kurier DPD', cost: 15 }]);
  });

  it('gives no VAT when the page labels its prices both ways', () => {
    const doc = page('<p>Darmowa dostawa od 300 zł netto.</p><ul><li>Kurier DPD 15 zł brutto</li></ul>', STORE);
    const p = proposeShipping([{ doc, url: STORE }], TODAY);
    expect(p.vat).toBeUndefined();
    expect(sanitizeShipping(p, STORE)).toBeNull();
  });
});
