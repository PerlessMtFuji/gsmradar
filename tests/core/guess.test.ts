import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { type CardGuess, badgeFromPick, cardFromPicks, fieldFromPick, guessCards } from '../../src/core/guess';
import { type CardReader, readCards } from '../../src/core/recipeAdapter';
import type { FieldRead } from '../../src/shared/recipe';

const PAGE = 'https://sklep.pl/szukaj?q=bateria+iphone';
const QUERY = 'bateria iphone';

const page = (body: string): Document =>
  new JSDOM(`<!doctype html><html><body>${body}</body></html>`, { url: PAGE }).window.document;

const repeat = (n: number, f: (i: number) => string): string => Array.from({ length: n }, (_, i) => f(i + 1)).join('');

/** One product card: name link in a heading plus whatever `extra` holds. */
const card = (i: number, extra = `<span class="price">${100 + i},00 zł</span>`, href = `/p/${i}`): string =>
  `<article class="product"><h2 class="name"><a href="${href}">Bateria iPhone ${10 + i}</a></h2>${extra}</article>`;

const reader = (g: CardGuess, price: FieldRead = g.prices[0]?.read ?? { selector: '' }): CardReader => ({
  id: 't',
  homeUrl: PAGE,
  currency: 'PLN',
  vatMode: 'nieznane',
  card: g.card,
  fields: { ...g.fields, price },
});

const brutto = { preferVat: 'brutto' } as const;
const ONE_TO_FIVE = [1, 2, 3, 4, 5];

describe('guessCards', () => {
  const shop = page(`
    <aside><ul class="menu">${repeat(8, (i) => `<li><a href="/kategoria/${i}">Kategoria ${i}</a></li>`)}</ul></aside>
    <main><div class="list">${repeat(5, (i) => card(i))}</div></main>
    <section class="recommended">${repeat(
      4,
      (i) => `<div class="tile"><a href="/r/${i}">Szkło hartowane ${i}</a><span class="price">${20 + i},00 zł</span></div>`,
    )}</section>`);

  it('proposes the five result cards first, not the side menu or the recommended tiles', () => {
    const [first] = guessCards(shop, PAGE, QUERY, brutto);
    expect(first).toBeDefined();
    const cards = [...shop.querySelectorAll(first!.card)];
    expect(cards).toHaveLength(5);
    expect(cards.every((c) => c.matches('article.product'))).toBe(true);

    const run = readCards(shop, PAGE, reader(first!));
    expect(run.products.map((p) => p.title)).toEqual(ONE_TO_FIVE.map((i) => `Bateria iPhone ${10 + i}`));
    expect(run.products.map((p) => p.url)).toEqual(ONE_TO_FIVE.map((i) => `https://sklep.pl/p/${i}`));
    expect(run.products.map((p) => p.price.amount)).toEqual([101, 102, 103, 104, 105]);
  });

  it('takes the cards, not the grid rows holding them', () => {
    const row = (from: number) => `<div class="row">${repeat(3, (i) => `<div class="col">${card(from + i)}</div>`)}</div>`;
    const doc = page(`<main><div class="grid">${row(0)}${row(3)}${row(6)}${row(9)}</div></main>`);
    const guesses = guessCards(doc, PAGE, QUERY, brutto);
    expect(readCards(doc, PAGE, reader(guesses[0]!)).products.map((p) => p.url)).toEqual(
      Array.from({ length: 12 }, (_, i) => `https://sklep.pl/p/${i + 1}`),
    );
    expect(guesses.some((g) => [...doc.querySelectorAll(g.card)].some((c) => c.matches('.row')))).toBe(false);
  });

  it('prefers the list whose names hold the query words, ignoring case and diacritics', () => {
    const list = (cls: string, name: string) =>
      `<div class="${cls}">${repeat(4, (i) => `<div class="item"><a href="/${cls}/${i}">${name} ${i}</a><span class="price">${i},00 zł</span></div>`)}</div>`;
    const doc = page(`${list('other', 'Szkło hartowane')}${list('hits', 'WYŚWIETLACZ Samsung')}`);
    const [g] = guessCards(doc, PAGE, 'wyswietlacz', brutto);
    expect(readCards(doc, PAGE, reader(g!)).products.map((p) => p.title)).toEqual(
      [1, 2, 3, 4].map((i) => `WYŚWIETLACZ Samsung ${i}`),
    );
  });

  it.each([
    ['display: none', 'style="display: none"'],
    ['the hidden attribute', 'hidden'],
  ])('prefers the shown cards to a copy of them hidden with %s, even when the copy names them in full', (_n, hide) => {
    // The same products drawn twice: a visible grid with shortened names, a hidden list with full names.
    const doc = page(
      `<main><div class="grid">${repeat(5, (i) => `<div class="tile"><a href="/p/${i}">Bateria...</a><span class="price">${100 + i},00 zł</span></div>`)}</div>` +
        `<div class="list" ${hide}>${repeat(5, (i) => `<div class="row"><a href="/p/${i}">Bateria iPhone ${10 + i}</a><span class="price">${100 + i},00 zł</span></div>`)}</div></main>`,
    );
    const [g] = guessCards(doc, PAGE, QUERY, brutto);
    expect([...doc.querySelectorAll(g!.card)].every((c) => c.matches('.tile'))).toBe(true);
  });

  describe('cards holding a second text link', () => {
    const twoLinks = (price: string, moreHref: (i: number) => string) =>
      page(
        `<main>${repeat(
          5,
          (i) =>
            `<div class="product"><a class="name" href="/p/${i}">Bateria iPhone ${i}</a><a class="more" href="${moreHref(i)}">Szczegóły</a>${price}</div>`,
        )}</main>`,
      );
    const bareLinkGuesses = (doc: Document, gs: CardGuess[]) =>
      gs.filter((g) => [...doc.querySelectorAll(g.card)].every((c) => c.tagName === 'A'));

    it.each([
      ['the same address', (i: number) => `/p/${i}`],
      ['another address', (i: number) => `/p/${i}/opinie`],
    ])('keeps the cards when no price is shown and the second link leads to %s', (_n, moreHref) => {
      const doc = twoLinks('', moreHref);
      const gs = guessCards(doc, PAGE, QUERY, brutto);
      expect(gs[0]).toBeDefined();
      expect([...doc.querySelectorAll(gs[0]!.card)]).toEqual([...doc.querySelectorAll('div.product')]);
      expect(readCards(doc, PAGE, reader(gs[0]!)).products.map((p) => p.title)).toEqual(ONE_TO_FIVE.map((i) => `Bateria iPhone ${i}`));
      expect(bareLinkGuesses(doc, gs)).toEqual([]);
    });

    it('does not offer the links inside priced cards as cards of their own', () => {
      const doc = twoLinks('<span class="price">99,00 zł</span>', (i) => `/p/${i}`);
      const gs = guessCards(doc, PAGE, QUERY, brutto);
      expect([...doc.querySelectorAll(gs[0]!.card)]).toEqual([...doc.querySelectorAll('div.product')]);
      expect(bareLinkGuesses(doc, gs)).toEqual([]);
    });
  });

  describe('price order', () => {
    const vatShop = page(
      `<main>${repeat(5, (i) =>
        card(i, `<span class="price-net">${100 + i},00 zł netto</span><span class="price-gross">${123 + i},00 zł brutto</span>`),
      )}</main>`,
    );
    const amounts = (g: CardGuess, i: number) =>
      readCards(vatShop, PAGE, reader(g, g.prices[i]!.read)).products.map((p) => p.price.amount);

    it('puts the price labelled as the "compare prices" setting first', () => {
      const [g] = guessCards(vatShop, PAGE, QUERY, brutto);
      expect(g!.prices.map((p) => p.vat)).toEqual(['brutto', 'netto']);
      expect(amounts(g!, 0)).toEqual([124, 125, 126, 127, 128]);
      expect(amounts(g!, 1)).toEqual([101, 102, 103, 104, 105]);
    });

    it('turns the order round for netto', () => {
      const [g] = guessCards(vatShop, PAGE, QUERY, { preferVat: 'netto' });
      expect(g!.prices.map((p) => p.vat)).toEqual(['netto', 'brutto']);
      expect(amounts(g!, 0)).toEqual([101, 102, 103, 104, 105]);
    });

    it('reads a VAT label standing right after the price as an element of its own', () => {
      const doc = page(
        `<main>${repeat(5, (i) =>
          card(
            i,
            `<div class="box"><span class="net">${100 + i},00 zł</span><span class="tag">netto</span>` +
              `<span class="gross">${123 + i},00 zł</span><span class="tag">brutto</span></div>`,
          ),
        )}</main>`,
      );
      const [g] = guessCards(doc, PAGE, QUERY, brutto);
      expect(g!.prices.map((p) => p.vat)).toEqual(['brutto', 'netto']);
      expect(readCards(doc, PAGE, reader(g!)).products.map((p) => p.price.amount)).toEqual([124, 125, 126, 127, 128]);
    });

    it('takes no label from a neighbour that is itself a price', () => {
      const doc = page(
        `<main>${repeat(5, (i) => card(i, `<div class="box"><span class="a">${100 + i},00 zł</span><span class="b">${123 + i},00 zł brutto</span></div>`))}</main>`,
      );
      const [g] = guessCards(doc, PAGE, QUERY, brutto);
      expect(g!.prices.map((p) => p.vat)).toEqual(['brutto', null]);
    });

    it('puts a struck-through old price last', () => {
      const doc = page(`<main>${repeat(5, (i) => card(i, `<div class="prices"><del>199 zł</del> <span>149 zł</span></div>`))}</main>`);
      const [g] = guessCards(doc, PAGE, QUERY, brutto);
      const first = readCards(doc, PAGE, reader(g!, g!.prices[0]!.read)).products;
      const last = readCards(doc, PAGE, reader(g!, g!.prices[g!.prices.length - 1]!.read)).products;
      expect(g!.prices.length).toBeGreaterThanOrEqual(2);
      expect(first.every((p) => p.price.amount === 149)).toBe(true);
      expect(last.every((p) => p.price.amount === 199)).toBe(true);
    });
  });

  it('needs three cards by default; minCards lowers the bar', () => {
    const doc = page(`<main>${repeat(2, (i) => card(i))}</main>`);
    expect(guessCards(doc, PAGE, QUERY, brutto)).toEqual([]);
    const guesses = guessCards(doc, PAGE, QUERY, { ...brutto, minCards: 2 });
    expect(guesses).toHaveLength(1);
    expect(doc.querySelectorAll(guesses[0]!.card)).toHaveLength(2);
  });

  it('proposes nothing when the cards link only to another domain', () => {
    const doc = page(`<main>${repeat(5, (i) => card(i, undefined, `https://inny.pl/p/${i}`))}</main>`);
    expect(guessCards(doc, PAGE, QUERY, brutto)).toEqual([]);
  });

  it('proposes cards without any amount with an empty price list', () => {
    const doc = page(`<main>${repeat(5, (i) => card(i, '<span class="price">Zapytaj o cenę</span>'))}</main>`);
    const [g] = guessCards(doc, PAGE, QUERY, brutto);
    expect(doc.querySelectorAll(g!.card)).toHaveLength(5);
    expect(g!.prices).toEqual([]);
  });

  describe('availability', () => {
    it('points at the element saying whether the product is in stock', () => {
      const doc = page(
        `<main>${repeat(5, (i) => card(i, `<span class="price">${100 + i},00 zł</span><div class="stock">${i % 2 ? 'Dostępny' : 'Brak'}</div>`))}</main>`,
      );
      const [g] = guessCards(doc, PAGE, QUERY, brutto);
      expect(g!.fields.availability).toBeDefined();
      const cards = [...doc.querySelectorAll(g!.card)];
      expect(cards.map((c) => c.querySelector(g!.fields.availability!.selector))).toEqual(cards.map((c) => c.querySelector('.stock')));
      expect(readCards(doc, PAGE, reader(g!)).products.map((p) => p.inStock)).toEqual([true, false, true, false, true]);
    });

    // IdoSell: nothing on products in stock, a label on the picture of those that are not.
    const badged = (out: number[], other = ''): Document =>
      page(
        `<main>${repeat(8, (i) =>
          card(
            i,
            `<strong class="labels">${i === 2 ? other : ''}${out.includes(i) ? '<span class="label off">Chwilowo niedostępny</span>' : ''}</strong><span class="price">${100 + i},00 zł</span>`,
          ),
        )}</main>`,
      );

    it('reads a badge that only unavailable products carry', () => {
      const doc = badged([2, 5, 6]);
      const [g] = guessCards(doc, PAGE, QUERY, brutto);
      expect(g!.fields.availability).toMatchObject({ whenAbsent: 'in-stock' });
      expect(readCards(doc, PAGE, reader(g!)).products.map((p) => p.inStock)).toEqual([true, false, true, true, false, false, true, true]);
    });

    it('reads the badge even when a single product carries it', () => {
      const doc = badged([4]);
      const [g] = guessCards(doc, PAGE, QUERY, brutto);
      expect(readCards(doc, PAGE, reader(g!)).products.map((p) => p.inStock)).toEqual([true, true, true, false, true, true, true, true]);
    });

    it('never reads another label in the same place as unavailable', () => {
      const doc = badged([2, 5], '<span class="label new">Nowość</span>');
      const [g] = guessCards(doc, PAGE, QUERY, brutto);
      const stock = readCards(doc, PAGE, reader(g!)).products.map((p) => p.inStock);
      expect(stock[1]).toBe(false);
      expect(stock[4]).toBe(false);
      expect(stock.filter((s) => s === false)).toHaveLength(2);
    });

    it('leaves availability out when no card says anything about stock', () => {
      const [g] = guessCards(shop, PAGE, QUERY, brutto);
      expect(g!.fields.availability).toBeUndefined();
    });
  });
});

describe('fieldFromPick', () => {
  const doc = page(
    `<main><div class="list">${repeat(5, (i) =>
      card(i, `${i === 1 ? '<span class="badge">promocja</span>' : ''}<div class="box"><span class="price">${100 + i},00 zł</span></div>`),
    )}</div></main><footer><span class="price">Darmowa dostawa od 300 zł</span></footer>`,
  );
  const first = () => doc.querySelector('article.product')!;

  it('generalises a price picked in the first card to a read that gives an amount on every card', () => {
    const read = fieldFromPick(doc, 'article.product', first().querySelector('.price')!);
    expect(read).not.toBeNull();
    const run = readCards(doc, PAGE, {
      id: 't',
      homeUrl: PAGE,
      currency: 'PLN',
      vatMode: 'nieznane',
      card: 'article.product',
      fields: { title: { selector: 'h2 a' }, url: { selector: 'h2 a', attr: 'href' }, price: read! },
    });
    expect(run.products.map((p) => p.price.amount)).toEqual([101, 102, 103, 104, 105]);
  });

  it('refuses an element only the first card has', () => {
    expect(fieldFromPick(doc, 'article.product', first().querySelector('.badge')!)).toBeNull();
  });

  it('refuses an element outside the cards', () => {
    expect(fieldFromPick(doc, 'article.product', doc.querySelector('footer .price')!)).toBeNull();
  });
});

describe('badgeFromPick', () => {
  const doc = page(
    `<main>${repeat(6, (i) =>
      card(i, `${i % 3 === 0 ? '<span class="off">Wyprzedane</span>' : ''}${i === 1 ? '<span class="promo">promocja</span>' : ''}<span class="price">${100 + i},00 zł</span>`),
    )}</main>`,
  );
  const cardOf = (n: number) => doc.querySelectorAll('article.product')[n - 1]!;

  it('takes a badge clicked on any unavailable product', () => {
    const read = badgeFromPick(doc, 'article.product', cardOf(3).querySelector('.off')!);
    expect(read).toEqual({ selector: '.off', whenAbsent: 'in-stock' });
  });

  it('refuses an element that does not say the product is unavailable', () => {
    expect(badgeFromPick(doc, 'article.product', cardOf(1).querySelector('.promo')!)).toBeNull();
    expect(badgeFromPick(doc, 'article.product', cardOf(1).querySelector('.price')!)).toBeNull();
  });
});

describe('cardFromPicks', () => {
  const doc = page(`
    <main><div class="list">${repeat(5, (i) => card(i))}</div></main>
    <section class="recommended">${repeat(
      4,
      (i) => `<div class="tile"><h3><a href="/r/${i}">Szkło hartowane ${i}</a></h3><span class="price">${20 + i},00 zł</span></div>`,
    )}</section>`);
  const names = () => [...doc.querySelectorAll('article.product h2 a')];

  it('turns the names of the first two products into a selector for all five cards and nothing else', () => {
    const [a, b] = names();
    const selector = cardFromPicks(doc, a!, b!);
    expect(selector).not.toBeNull();
    expect([...doc.querySelectorAll(selector!)]).toEqual([...doc.querySelectorAll('article.product')]);
  });

  it('refuses two names from different lists', () => {
    const tileName = doc.querySelector('.tile h3 a')!;
    expect(cardFromPicks(doc, names()[0]!, tileName)).toBeNull();
  });

  it('refuses two names from different lists even when the lists look alike', () => {
    const lists = page(['list', 'recommended', 'bestsellers'].map((cls) => `<div class="${cls}">${repeat(4, (i) => card(i))}</div>`).join(''));
    const a = lists.querySelector('.list h2 a')!;
    const b = lists.querySelector('.recommended h2 a')!;
    expect(cardFromPicks(lists, a, b)).toBeNull();
  });
});
