import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { magboss } from '../../src/adapters/magboss';
import { marcell } from '../../src/adapters/marcell';
import { mobilesentrix } from '../../src/adapters/mobilesentrix';
import type { CardRun } from '../../src/core/recipeAdapter';
import {
  checkRun,
  findEmptySelector,
  findLoggedInSelector,
  NONSENSE_QUERY,
  priceRate,
  holdsPhrase,
  searchFromObservation,
  type SearchObservation,
} from '../../src/core/teachChecks';
import { MAX_RECIPE_TEXT } from '../../src/shared/recipe';
import type { Product } from '../../src/shared/types';
import { loadFixture } from '../adapters/contract';

/** Saved store pages are large: parsing and comparing them can take seconds under the full parallel run. */
const SLOW = 20_000;
const html = (body: string): Document => new JSDOM(`<!DOCTYPE html><html><body>${body}</body></html>`).window.document;

describe('holdsPhrase', () => {
  it.each([
    'https://x.pl/szukaj?q=lcd+iPhone',
    'https://x.pl/szukaj/LCD%20iphone/2',
    'https://x.pl/login?back=%2Fszukaj%3Fq%3Dlcd%2Biphone',
    'https://x.pl/login?back=%2Fszukaj%3Fq%3Dlcd%2520iphone',
  ])('finds it in %s', (url) => expect(holdsPhrase(url, 'lcd iphone')).toBe(true));
  it.each(['https://x.pl/logowanie', 'https://x.pl/login?back=moje-konto', 'https://x.pl/%zz?q=lcd'])('does not find it in %s', (url) =>
    expect(holdsPhrase(url, 'lcd iphone')).toBe(false),
  );
  it('reads Polish letters', () => expect(holdsPhrase('https://x.pl/szukaj?q=ta%C5%9Bma', 'Taśma')).toBe(true));
  it.each([
    ['lcd iphone', 'szukaj/lcd-iphone'],
    ['lcd iphone', 'szukaj/lcd_iphone.html'],
    ['lcd-iphone', 'szukaj/lcd%2Diphone'],
    ['LCD S21+ 6.1', 'szukaj/lcd-s21-6-1'],
    ['LCD S21+ 6.1', 'szukaj?q=lcd+s21%2B+6.1'],
  ])('finds %j written the way of the store in %s', (phrase, path) => expect(holdsPhrase(`https://x.pl/${path}`, phrase)).toBe(true));
  it('takes a short phrase only as whole words', () => {
    for (const [path, phrase, held] of [
      ['szukaj?q=', 'sz', false],
      ['search?q=', 'chq', false],
      ['szukaj/s8-plus', 's8+', true],
      ['szukaj/s-8', 'S8', true],
      ['szukaj/lcd?q=', 'lcd', true],
    ] as const) {
      expect(holdsPhrase(`https://x.pl/${path}`, phrase), path).toBe(held);
    }
  });
  it('knows a phrase in another alphabet, and only where it is', () => {
    expect(holdsPhrase('https://x.pl/szukaj', 'экран')).toBe(false);
    expect(holdsPhrase(`https://x.pl/szukaj/${encodeURIComponent('экран')}`, 'Экран')).toBe(true);
  });
  it('does not take the name of the store for the phrase', () => {
    expect(holdsPhrase('https://baterie.pl/szukaj', 'baterie')).toBe(false);
    expect(holdsPhrase('https://baterie.pl/szukaj/baterie', 'baterie')).toBe(true);
  });
});

describe('searchFromObservation', () => {
  it('finds the phrase after the host of a store named after it', () => {
    const o = { query: 'baterie', pageUrl: 'https://baterie.pl/', inputSelector: '#q' };
    const template = 'https://baterie.pl/szukaj?q={query}';
    expect(searchFromObservation({ ...o, resultUrl: 'https://baterie.pl/szukaj?q=baterie' })).toEqual({ kind: 'url', template });
    expect(searchFromObservation({ ...o, resultUrl: 'https://baterie.pl/szukaj' })).toMatchObject({ kind: 'form' });
  });

  it('does not search a very long address', () => {
    const from = performance.now();
    const resultUrl = `https://x.pl/szukaj?${'%41'.repeat(1_000_000)}&q=lcd`;
    expect(searchFromObservation({ query: 'lcd', pageUrl: 'https://x.pl/', resultUrl, inputSelector: '#q' })).toMatchObject({ kind: 'form' });
    expect(performance.now() - from).toBeLessThan(1000);
  });

  const obs = (query: string, resultUrl: string): SearchObservation => ({
    query,
    pageUrl: 'https://x.pl/',
    resultUrl,
    inputSelector: '#search',
    submitSelector: 'button.go',
  });
  const form = { kind: 'form', url: 'https://x.pl/', inputSelector: '#search', submitSelector: 'button.go' };

  it('finds a +-encoded query in the address', () => {
    expect(searchFromObservation(obs('bateria iphone 11', 'https://x.pl/szukaj?s=bateria+iphone+11&a=1'))).toEqual({
      kind: 'url',
      template: 'https://x.pl/szukaj?s={query}&a=1',
    });
  });

  it('finds a %20-encoded query in the address', () => {
    expect(searchFromObservation(obs('bateria iphone 11', 'https://x.pl/szukaj?s=bateria%20iphone%2011&a=1'))).toEqual({
      kind: 'url',
      template: 'https://x.pl/szukaj?s={query}&a=1',
    });
  });

  it('finds a query with Polish letters, percent-encoded, ignoring case', () => {
    expect(searchFromObservation(obs('Wyświetlacz Żółty', 'https://x.pl/szukaj?s=wy%C5%9Bwietlacz+%c5%bc%C3%B3%C5%82ty'))).toEqual({
      kind: 'url',
      template: 'https://x.pl/szukaj?s={query}',
    });
  });

  it('finds a query in the path', () => {
    expect(searchFromObservation(obs('bateria iphone 11', 'https://x.pl/search/bateria%20iphone%2011'))).toEqual({
      kind: 'url',
      template: 'https://x.pl/search/{query}',
    });
  });

  it('keeps the order and the encoding of the parameters, and drops the fragment', () => {
    expect(searchFromObservation(obs('lcd', 'https://x.pl/s?cat=A%2FB&q=LCD#top'))).toEqual({
      kind: 'url',
      template: 'https://x.pl/s?cat=A%2FB&q={query}',
    });
  });

  it('leaves session parameters out of the address', () => {
    expect(searchFromObservation(obs('lcd', 'https://x.pl/?q=lcd&sid=DEMO'))).toEqual({ kind: 'url', template: 'https://x.pl/?q={query}' });
  });

  it('falls back to the field when the address holds a parameter it does not know', () => {
    const o = { ...obs('lcd', 'https://x.pl/szukaj?q=lcd&dziwny=DEMO'), pageUrl: 'https://jan:DEMO@x.pl/start?page=2&sid=DEMO#DEMO' };
    expect(searchFromObservation(o)).toEqual({ ...form, url: 'https://x.pl/start?page=2' });
    expect(searchFromObservation(obs('lcd', 'https://x.pl/#/szukaj/lcd'))).toEqual(form);
  });

  it('falls back to the field when the query is not in the address', () => {
    expect(searchFromObservation(obs('bateria iphone 11', 'https://x.pl/szukaj?id=42'))).toEqual(form);
  });

  it('leaves out submitSelector when none was observed (Enter)', () => {
    const { submitSelector: _drop, ...o } = obs('lcd', 'https://x.pl/szukaj?id=42');
    expect(searchFromObservation(o)).toEqual({ kind: 'form', url: 'https://x.pl/', inputSelector: '#search' });
    expect('submitSelector' in searchFromObservation(o)).toBe(false);
  });

  it('treats a one-letter query as ambiguous', () => {
    expect(searchFromObservation(obs('a', 'https://x.pl/szukaj?s=a'))).toEqual(form);
  });

  it('treats a query found twice as ambiguous', () => {
    expect(searchFromObservation(obs('lcd', 'https://x.pl/lcd/szukaj?s=lcd'))).toEqual(form);
    expect(searchFromObservation(obs('lcd', 'https://x.pl/szukaj?s=lcd&cat=lcds'))).toEqual(form);
  });

  it('does not cut a query out of the middle of a longer value', () => {
    expect(searchFromObservation(obs('lcd', 'https://x.pl/szukaj?s=lcds'))).toEqual(form);
  });

  it('only builds a template on the same https host', () => {
    expect(searchFromObservation(obs('lcd', 'https://other.pl/szukaj?s=lcd'))).toEqual(form);
    expect(searchFromObservation(obs('lcd', 'http://x.pl/szukaj?s=lcd'))).toEqual(form);
    expect(searchFromObservation(obs('lcd', 'not a url'))).toEqual(form);
  });

  describe('long addresses fit a saved store', () => {
    const tracking = `utm_source=${'x'.repeat(300)}&returnUrl=${'%2F'.repeat(100)}`;

    it('keeps only the search parameter of an over-long query string', () => {
      const s = searchFromObservation(obs('lcd iphone', `https://x.pl/szukaj?${tracking}&q=lcd+iphone&sid=${'a'.repeat(200)}#top`));
      expect(s).toEqual({ kind: 'url', template: 'https://x.pl/szukaj?q={query}' });
    });

    it('drops the query string when the phrase sits in the path', () => {
      const s = searchFromObservation(obs('lcd iphone', `https://x.pl/search/lcd%20iphone?${tracking}`));
      expect(s).toEqual({ kind: 'url', template: 'https://x.pl/search/{query}' });
    });

    it('falls back to the field when even the shortened address is too long', () => {
      const s = searchFromObservation(obs('lcd iphone', `https://x.pl/${'p/'.repeat(260)}szukaj?q=lcd+iphone&${tracking}`));
      expect(s.kind).toBe('form');
    });

    it('shortens a long start page of the field search to its path', () => {
      const o = { ...obs('lcd', 'https://x.pl/szukaj?id=42'), pageUrl: `https://x.pl/sklep?${tracking}` };
      expect(searchFromObservation(o)).toMatchObject({ kind: 'form', url: 'https://x.pl/sklep' });
    });

    it('never returns an address longer than a saved store may hold', () => {
      for (const resultUrl of [
        `https://x.pl/szukaj?${tracking}&q=lcd+iphone`,
        `https://x.pl/search/lcd%20iphone?${tracking}`,
        `https://x.pl/${'p/'.repeat(260)}?q=lcd+iphone`,
      ]) {
        const o = { ...obs('lcd iphone', resultUrl), pageUrl: `https://x.pl/${'k/'.repeat(300)}` };
        const s = searchFromObservation(o);
        expect(s.kind).not.toBe('relearn');
        expect((s.kind === 'url' ? s.template : s.kind === 'form' ? s.url : '').length).toBeLessThanOrEqual(MAX_RECIPE_TEXT);
      }
    });
  });

  it('a template round-trips through encodeURIComponent like adapterFromRecipe does', () => {
    const s = searchFromObservation(obs('bateria iphone 11', 'https://x.pl/szukaj?s=bateria+iphone+11&a=1'));
    expect(s.kind).toBe('url');
    if (s.kind !== 'url') return;
    const url = s.template.replace('{query}', () => encodeURIComponent('wyświetlacz 13'));
    expect(new URL(url).searchParams.get('s')).toBe('wyświetlacz 13');
  });
});

describe('checkRun / priceRate', () => {
  const product = (amount: number | null): Product => ({
    storeId: 's',
    title: 't',
    price: { amount, currency: 'PLN', vatMode: 'brutto', text: amount === null ? '' : String(amount) },
    availabilityText: '',
    inStock: null,
    url: 'https://x.pl/p',
  });
  const run = (matched: number, priced: number, unpriced: number): CardRun => ({
    matched,
    products: [...Array.from({ length: priced }, () => product(10)), ...Array.from({ length: unpriced }, () => product(null))],
  });

  it('too few cards', () => {
    expect(checkRun(run(10, 2, 0), 3)).toBe('too-few');
  });
  it('the card selector catches too much', () => {
    expect(checkRun(run(10, 8, 0), 3)).toBe('not-cards');
  });
  it('too few cards with an amount', () => {
    expect(checkRun(run(10, 7, 3), 3)).toBe('few-prices');
    expect(priceRate(run(10, 7, 3))).toBeCloseTo(0.7);
  });
  it('passes at the thresholds', () => {
    expect(checkRun(run(11, 8, 2), 3)).toBeNull();
    expect(priceRate(run(11, 8, 2))).toBeCloseTo(0.8);
  });
  it('one priced card is enough for the second attempt', () => {
    expect(checkRun(run(1, 1, 0), 1)).toBeNull();
  });
  it('reports too-few before the other problems', () => {
    expect(checkRun(run(10, 0, 2), 3)).toBe('too-few');
    expect(checkRun(run(10, 0, 8), 3)).toBe('not-cards');
  });
  it('price rate of an empty run is 0', () => {
    expect(priceRate(run(0, 0, 0))).toBe(0);
  });
});

describe('NONSENSE_QUERY', () => {
  it('is the agreed nonsense phrase', () => {
    expect(NONSENSE_QUERY).toBe('qzxv7jwk3');
  });
});

const hitsIn = (doc: Document, sel: string): boolean => doc.querySelector(sel) !== null;

describe('findEmptySelector', () => {
  it('prefers the smallest element with a no-results phrase', () => {
    const empty = html('<main id="main"><div class="box"><p class="msg">Brak wyników dla „qzxv7jwk3”.</p></div></main>');
    const results = html('<main id="main"><div class="box"><ul><li>LCD</li></ul></div></main>');
    const sel = findEmptySelector(empty, [results]);
    expect(sel).not.toBeNull();
    expect(empty.querySelector(sel!)?.className).toBe('msg');
    expect(hitsIn(results, sel!)).toBe(false);
  });

  it('matches phrases regardless of case and diacritics', () => {
    const empty = html('<div><span class="info">NIE ZNALEZIONO produktów</span></div>');
    const results = html('<div><span class="other">LCD</span></div>');
    const sel = findEmptySelector(empty, [results]);
    expect(sel).not.toBeNull();
    expect(empty.querySelector(sel!)?.textContent).toContain('NIE ZNALEZIONO');
  });

  it('ignores the phrase inside scripts', () => {
    const empty = html('<div class="box"><script>var t="no results";</script></div>');
    const results = html('<div class="box"></div>');
    expect(findEmptySelector(empty, [results])).toBeNull();
  });

  it('skips selectors that also hit a results page and climbs to an ancestor', () => {
    const empty = html('<section id="nothing"><p class="note">Nothing found</p></section>');
    const results = html('<p class="note">2 products</p>');
    expect(findEmptySelector(empty, [results])).toBe('#nothing');
  });

  it('must miss every results page', () => {
    const empty = html('<p class="note">Nothing found</p>');
    expect(findEmptySelector(empty, [html('<p>LCD</p>'), html('<p class="note">2</p>')])).toBeNull();
  });

  it('falls back to a stable id or class present only on the empty page', () => {
    const empty = html('<div class="list"><div id="search-empty-box"><img src="x.png"></div></div>');
    const results = html('<div class="list"><div class="card">LCD</div></div>');
    expect(findEmptySelector(empty, [results])).toBe('#search-empty-box');
  });

  it('never uses ids that UI libraries generate', () => {
    const empty = html('<div id="radix-_r_1d_"></div><div id="_r_2_"></div><div class="list"></div>');
    expect(findEmptySelector(empty, [html('<div class="list"></div>')])).toBeNull();
  });

  it('anchors a classless phrase element to a nameable parent', () => {
    const empty = html('<div class="results"><div data-v-1="">Nie znaleziono żadnych artykułów.</div></div>');
    const results = html('<div class="results"><div class="list"><div>LCD</div></div></div>');
    expect(findEmptySelector(empty, [results])).toBe('div.results > div:not([class])');
  });

  it('returns null when nothing tells the pages apart', () => {
    const doc = html('<div class="list"></div>');
    expect(findEmptySelector(doc, [html('<div class="list"></div>')])).toBeNull();
  });

  it('does not take a widget or wrapper id with no "no results" meaning', () => {
    const empty = html('<div id="chat-widget"><span class="popup-bubble">Hi</span></div><div class="list"></div>');
    expect(findEmptySelector(empty, [html('<div class="list"></div>')])).toBeNull();
  });

  it('takes a page-not-found style class rather than the wrapper id on the same element', () => {
    const empty = html('<section id="content" class="page-content page-not-found"><p>Przepraszamy</p></section>');
    const results = html('<section id="main" class="page-content"><p>LCD</p></section>');
    expect(findEmptySelector(empty, [results])).toBe('.page-not-found');
  });

  it('knows the Polish stem "nie znalez..." (Nie znaleźliśmy wyników)', () => {
    const empty = html('<p class="msg">Nie znaleźliśmy wyników pasujących do zapytania</p>');
    const results = html('<p>LCD</p>');
    expect(findEmptySelector(empty, [results])).toBe('p.msg');
  });

  it('returns null when only a positional path would separate', () => {
    const empty = html('<div class="wrap"><p>x</p><p>Brak wyników</p></div>');
    const results = html('<div class="wrap"><p>a</p></div>');
    expect(findEmptySelector(empty, [results])).toBeNull();
  });

  it('prefers a meaningful class over utility classes', () => {
    const empty = html('<div class="search-empty"><p class="text-center">Brak wyników</p></div>');
    const results = html('<div class="grid"><p>LCD</p></div>');
    expect(findEmptySelector(empty, [results])).toBe('div.search-empty');
  });

  describe('on saved store pages', () => {
    const stores: Array<{ id: string; url: string; expected: string | null }> = [
      { id: 'marcell', url: marcell.homeUrl, expected: '.page-not-found' },
      { id: 'gsmok', url: 'https://gsmok.pl/search', expected: 'div.col-auto.font-size-13' },
      { id: 'mobilesentrix', url: mobilesentrix.homeUrl, expected: 'p.note-msg' },
      {
        id: 'magboss',
        url: 'https://magboss.pl/search?phrase=lcd%20iphone%2013&inDesc=true',
        expected: 'p.font-medium.text-2xl > span:not([class])',
      },
      { id: 'mobileparts', url: 'https://www.mobileparts.shop/pl', expected: 'div.results-container > div:not([class])' },
    ];
    for (const s of stores) {
      it(`${s.id}: ${s.expected ?? 'no marker'}`, () => {
        const empty = loadFixture(`tests/fixtures/${s.id}/empty.html`, s.url);
        const results = loadFixture(`tests/fixtures/${s.id}/lcd-iphone-13.html`, s.url);
        const sel = findEmptySelector(empty, [results]);
        expect(sel).toBe(s.expected);
        if (sel !== null) {
          expect(hitsIn(empty, sel)).toBe(true);
          expect(hitsIn(results, sel)).toBe(false);
        }
      }, SLOW);
    }
    it('pins a marker for at least 3 of the 5 stores', () => {
      expect(stores.filter((s) => s.expected !== null).length).toBeGreaterThanOrEqual(3);
    });
  });
});

describe('findLoggedInSelector', () => {
  const pairs = [
    {
      id: 'ccsonline',
      url: 'https://ccsonline.biz.pl/szukaj?controller=search&s=lcd',
      logged: 'logged-in-results.html',
      guest: 'guest-results.html',
    },
    { id: 'mobileparts', url: 'https://www.mobileparts.shop/pl', logged: 'logged-in-results.html', guest: 'lcd-iphone-13.html' },
    {
      id: 'magboss',
      url: 'https://magboss.pl/search?phrase=lcd&inDesc=true',
      logged: 'logged-in-results.html',
      guest: 'lcd-iphone-13.html',
    },
  ];
  for (const p of pairs) {
    it(`${p.id}: hits the logged-in page, not the guest page`, () => {
      const logged = loadFixture(`tests/fixtures/${p.id}/${p.logged}`, p.url);
      const guest = loadFixture(`tests/fixtures/${p.id}/${p.guest}`, p.url);
      const sel = findLoggedInSelector([logged], guest);
      expect(sel).not.toBeNull();
      expect(hitsIn(logged, sel!)).toBe(true);
      expect(hitsIn(guest, sel!)).toBe(false);
      expect(sel!.includes(':scope')).toBe(false);
    }, SLOW);
  }

  it('prefers an href marker over the element path', () => {
    const logged = html('<header><a href="/konto">Moje konto</a><a href="/account/orders">Zamówienia</a></header>');
    const guest = html('<header><a href="/konto">Moje konto</a><a href="/login">Zaloguj</a></header>');
    expect(findLoggedInSelector([logged], guest)).toBe('a[href*="account/"]');
  });

  it('returns null for identical pages', () => {
    const url = 'https://ccsonline.biz.pl/szukaj?controller=search&s=lcd';
    const a = loadFixture('tests/fixtures/ccsonline/logged-in-results.html', url);
    const b = loadFixture('tests/fixtures/ccsonline/logged-in-results.html', url);
    expect(findLoggedInSelector([a], b)).toBeNull();
  }, SLOW);

  it('needs the marker on every logged-in page', () => {
    const a = html('<nav><a href="/logout">Wyloguj</a></nav>');
    const b = html('<nav><a href="/moje">Moje</a></nav>');
    const guest = html('<nav><a href="/login">Zaloguj</a></nav>');
    expect(findLoggedInSelector([a, b], guest)).toBeNull();
    const sel = findLoggedInSelector([a, a.cloneNode(true) as Document], guest);
    expect(sel).not.toBeNull();
  });

  it('finds a logout button by its text, ignoring case and diacritics', () => {
    const logged = html('<header><div class="bar"><button class="btn">WYLOGUJ SIĘ</button></div></header>');
    const guest = html('<header><div class="bar"><span>Witaj</span></div></header>');
    const sel = findLoggedInSelector([logged], guest);
    expect(sel).not.toBeNull();
    expect(logged.querySelector(sel!)?.textContent).toBe('WYLOGUJ SIĘ');
    expect(hitsIn(guest, sel!)).toBe(false);
  });

  it('never reads values of form fields', () => {
    const logged = html('<form><input class="q" value="wyloguj"></form>');
    const guest = html('<form></form>');
    expect(findLoggedInSelector([logged], guest)).toBeNull();
  });
});
