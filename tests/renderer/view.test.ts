// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderResults, sectionOpen } from '../../src/renderer/view';
import type { Arranged, ResultGroup, ResultSection, Row } from '../../src/shared/arrange';
import type { ShippingInfo } from '../../src/shared/shipping';
import type { Quality } from '../../src/shared/types';

function row(over: Partial<Row> = {}): Row {
  return {
    storeId: 'gsmok',
    title: 'LCD iPhone 13',
    price: { amount: 129, currency: 'PLN', vatMode: 'netto', text: '129,00 zł' },
    availabilityText: 'Dostępny',
    inStock: true,
    url: 'https://gsmok.pl/p/1',
    displayAmount: 129,
    converted: false,
    quality: 'zamiennik',
    colors: [],
    ...over,
  };
}

const names = new Map([['gsmok', 'GSMOK']]);
const group = (key: string, label: string, rows: Row[]): ResultGroup => ({ key, label, rows });
const section = (quality: Quality, groups: ResultGroup[], from: number | null = null): ResultSection => ({
  quality,
  count: groups.reduce((n, g) => n + g.rows.length, 0),
  from,
  groups,
});
const arranged = (sections: ResultSection[], notMatching = 0, filtered = 0): Arranged => ({
  sections,
  hidden: { notMatching, unavailable: 0, filtered },
  facets: { colors: {} },
});
/** One 'zamiennik' section holding the groups; most tests only care about rows. */
const render = (groups: ResultGroup[], notMatching = 0, filtered = 0) => {
  const el = document.createElement('div');
  renderResults(el, arranged(groups.length ? [section('zamiennik', groups)] : [], notMatching, filtered), names, 'netto');
  return el;
};
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('renderResults', () => {
  it('shows a product title as text, never as markup', () => {
    const title = '<img src=x onerror=alert(1)> LCD & iPhone';
    const el = render([group('pln', '', [row({ title })])]);
    expect(el.querySelector('td.title img')).toBeNull();
    expect(el.textContent).toContain(title);
    // The title is a real button, so the row can be reached and opened from the keyboard.
    const offer = el.querySelector<HTMLButtonElement>('td.title > button.offer');
    expect(offer?.type).toBe('button');
    expect(offer?.textContent).toBe(title);
  });

  it('shows store name, title, price with VAT mode and availability', () => {
    const cells = [...render([group('pln', '', [row()])]).querySelectorAll('tbody tr.result td')].map(text);
    expect(cells).toEqual(['ZAM', '', 'LCD iPhone 13', 'GSMOK', 'Dostępne', '129,00 zł netto']);
  });

  it('marks each row with where it leads', () => {
    const tr = render([group('pln', '', [row()])]).querySelector<HTMLElement>('tr.result');
    expect(tr?.dataset['storeId']).toBe('gsmok');
    expect(tr?.dataset['url']).toBe('https://gsmok.pl/p/1');
  });

  it('shows group headings in order, skipping the unlabelled main group', () => {
    const el = render([
      group('pln', '', [row()]),
      group('cur:EUR', 'Ceny w EUR', [row({ price: { amount: 41.5, currency: 'EUR', vatMode: 'nieznane', text: '€41.50' }, displayAmount: 41.5 })]),
      group('no-price', 'Bez odczytanej ceny', [row({ price: { amount: null, currency: 'PLN', vatMode: 'nieznane', text: 'Zaloguj się' }, displayAmount: null })]),
    ]);
    expect([...el.querySelectorAll('tr.group-heading')].map(text)).toEqual(['Ceny w EUR', 'Bez odczytanej ceny']);
  });

  it('marks a converted price and keeps the shop text in a tooltip', () => {
    const el = render([
      group('pln', '', [row({ price: { amount: 150, currency: 'PLN', vatMode: 'brutto', text: '150,00 zł brutto' }, displayAmount: 121.95, converted: true })]),
    ]);
    const cell = el.querySelector<HTMLElement>('td.price');
    expect(text(cell)).toBe('≈ 121,95 zł netto');
    // The amount stands apart from the note saying what kind of amount it is.
    expect(text(cell?.querySelector('span.amount'))).toBe('≈ 121,95 zł netto');
    expect(text(cell?.querySelector('span.amount > span.vat'))).toBe('netto');
    expect(cell?.querySelector('span.amount')?.classList.contains('unread')).toBe(false);
    expect(cell?.title).toBe('150,00 zł brutto');
  });

  it('shows foreign currency without a guessed VAT mode', () => {
    const el = render([
      group('cur:EUR', 'Ceny w EUR', [row({ price: { amount: 41.5, currency: 'EUR', vatMode: 'nieznane', text: '€41.50' }, displayAmount: 41.5 })]),
    ]);
    expect(text(el.querySelector('td.price'))).toBe('41,50 €');
  });

  it('flags PLN prices whose VAT mode is unknown', () => {
    const el = render([
      group('vat-unknown', 'Netto/brutto? — nie wiadomo', [row({ price: { amount: 90, currency: 'PLN', vatMode: 'nieznane', text: '90,00 zł' }, displayAmount: 90 })]),
    ]);
    expect(text(el.querySelector('td.price'))).toBe('90,00 zł netto/brutto?');
  });

  it('shows the shop text when the price could not be read', () => {
    const el = render([
      group('no-price', 'Bez odczytanej ceny', [row({ price: { amount: null, currency: 'PLN', vatMode: 'nieznane', text: 'od 129,00 zł' }, displayAmount: null })]),
    ]);
    expect(text(el.querySelector('td.price'))).toBe('od 129,00 zł');
    expect(text(el.querySelector('td.price span.amount.unread'))).toBe('od 129,00 zł');
    expect(el.querySelector('td.price span.vat')).toBeNull();
  });

  it('shows availability as one of four levels, with the count when the shop gives it', () => {
    const el = render([
      group('pln', '', [
        row({ availabilityText: 'Dużo na stanie' }),
        row({ availabilityText: 'Dostępność: 5 szt.' }),
        row({ availabilityText: 'Ostatnie szt.' }),
        row({ availabilityText: '', inStock: false }),
        row({ availabilityText: '', inStock: null }),
      ]),
    ]);
    const cells = [...el.querySelectorAll('td.availability > span.stock')];
    expect(cells.map(text)).toEqual(['Dostępne', 'Dostępne · 5 szt.', 'Ostatnie sztuki', 'Brak', '—']);
    expect(cells.map((c) => c.className)).toEqual([
      'stock stock-available', 'stock stock-available', 'stock stock-last', 'stock stock-out', 'stock stock-unknown',
    ]);
  });

  it("keeps the shop's own availability wording in the tooltip, as text", () => {
    const el = render([group('pln', '', [row({ availabilityText: 'Dużo na <b>stanie</b>' }), row({ availabilityText: '', inStock: null })])]);
    const [worded, silent] = [...el.querySelectorAll<HTMLElement>('td.availability > span.stock')];
    expect(worded?.title).toBe('Dużo na <b>stanie</b>');
    expect(worded?.querySelector('b')).toBeNull();
    expect(silent?.hasAttribute('title')).toBe(false);
  });

  it('wraps the store name so it can stand apart from the title', () => {
    const el = render([group('pln', '', [row()])]);
    expect(text(el.querySelector('td.store > span.store-name'))).toBe('GSMOK');
  });

  it('offers to show hidden results', () => {
    const el = render([group('pln', '', [row()])], 3);
    expect(text(el.querySelector('.hidden-note'))).toBe('Ukryto 3 niepasujących wyników — pokaż');
    expect(el.querySelector('.hidden-note button.show-hidden')).not.toBeNull();
  });

  it('shows no hidden-results note when nothing was hidden', () => {
    expect(render([group('pln', '', [row()])]).querySelector('.hidden-note')).toBeNull();
  });

  it('replaces what was rendered before', () => {
    const el = document.createElement('div');
    renderResults(el, arranged([section('zamiennik', [group('pln', '', [row(), row()])])]), names, 'netto');
    renderResults(el, arranged([section('zamiennik', [group('pln', '', [row()])])]), names, 'netto');
    expect(el.querySelectorAll('tr.result').length).toBe(1);
  });

  it('has a visually hidden header row', () => {
    const el = render([group('pln', '', [row()])]);
    expect(el.querySelector('table.sheet thead')?.classList.contains('vh')).toBe(true);
    expect([...el.querySelectorAll('thead th')].map(text)).toEqual(['', '', 'Nazwa', 'Hurtownia', 'Dostępność', 'Cena']);
  });

  it('spans group headings over all six columns', () => {
    const el = render([group('no-price', 'Bez odczytanej ceny', [row()])]);
    expect(el.querySelector<HTMLTableCellElement>('tr.group-heading td')?.colSpan).toBe(6);
  });

  it('leaves the thumbnail source for later and only stores where it comes from', () => {
    const el = render([group('pln', '', [row({ imageUrl: 'thumb://t/abc' })])]);
    const img = el.querySelector<HTMLImageElement>('td.thumb img');
    expect(img?.dataset['thumb']).toBe('thumb://t/abc');
    expect(img?.hasAttribute('src')).toBe(false);
    expect(img?.getAttribute('width')).toBe('48');
    expect(img?.getAttribute('height')).toBe('48');
    expect(img?.getAttribute('alt')).toBe('');
  });

  it('marks a row without a picture', () => {
    const el = render([group('pln', '', [row()])]);
    expect(el.querySelector('td.thumb.thumb-missing')).not.toBeNull();
    expect(el.querySelector('td.thumb img')).toBeNull();
  });

  it('says how many rows the filters hide even when none are left', () => {
    const el = render([], 0, 3);
    expect(el.querySelector('table')).toBeNull();
    expect(text(el.querySelector('.filtered-note'))).toContain('Filtry ukrywają 3');
    expect(el.querySelector('.filtered-note button.clear-filters')).not.toBeNull();
  });

  it('shows no filtered note when filters hide nothing', () => {
    expect(render([group('pln', '', [row()])]).querySelector('.filtered-note')).toBeNull();
  });

  it('marks a row of a store added by the user as its own', () => {
    const el = document.createElement('div');
    const own = row({ storeId: 'u-nowa-pl', url: 'https://nowa.pl/p/1' });
    renderResults(el, arranged([section('zamiennik', [group('pln', '', [row(), own])])]), new Map([...names, ['u-nowa-pl', 'Nowa']]), 'netto', new Set(['u-nowa-pl']));
    const [builtIn, user] = [...el.querySelectorAll('tr.result td.store')];
    expect(builtIn?.querySelector('.own-store')).toBeNull();
    expect(user?.querySelector('.own-store')?.textContent).toBe('własna');
    expect(user?.querySelector('.store-name')?.textContent).toBe('Nowa');
  });
});

describe('renderResults shipping badge', () => {
  const info: ShippingInfo = {
    currency: 'PLN',
    vat: 'netto',
    freeFrom: 300,
    methods: [{ label: 'kurier', cost: 9.99 }],
    checkedAt: '2026-12-01',
    sourceUrl: 'https://gsmok.pl/dostawa',
  };
  const withShipping = (rows: Row[], shipping: Map<string, ShippingInfo | null>) => {
    const el = document.createElement('div');
    renderResults(el, arranged([section('zamiennik', [group('pln', '', rows)])]), names, 'netto', new Set(), shipping);
    return el;
  };

  it('puts a cost badge behind the price, with the details as its title', () => {
    const el = withShipping([row()], new Map([['gsmok', info]]));
    const badge = el.querySelector('td.price span.ship.ship-cost');
    expect(badge?.textContent).toBe('+9,99 zł wysyłka');
    expect(badge?.getAttribute('title')).toBe(
      'Darmowa dostawa od 300 zł netto\nkurier: 9,99 zł netto\nSprawdzono: 2026-12-01',
    );
    expect(el.querySelector('td.price')?.firstChild?.textContent).toContain('129,00 zł netto');
    const price = el.querySelector('td.price');
    expect(price?.querySelector('br')?.nextSibling).toBe(badge);
  });
  it('marks a price at or above the free threshold', () => {
    const el = withShipping([row({ price: { amount: 300, currency: 'PLN', vatMode: 'netto', text: '300' }, displayAmount: 300 })], new Map([['gsmok', info]]));
    expect(el.querySelector('td.price span.ship.ship-free')?.textContent).toBe('wysyłka gratis');
  });
  it('marks an unreadable price with the info badge', () => {
    const el = withShipping([row({ price: { amount: null, currency: 'PLN', vatMode: 'nieznane', text: '' }, displayAmount: null })], new Map([['gsmok', info]]));
    expect(el.querySelector('td.price span.ship.ship-info')?.textContent).toContain('wysyłka');
  });
  it('shows no badge for a store without data, or without a map', () => {
    expect(withShipping([row()], new Map([['gsmok', null]])).querySelector('.ship')).toBeNull();
    expect(withShipping([row()], new Map()).querySelector('.ship')).toBeNull();
    expect(render([group('pln', '', [row()])]).querySelector('.ship')).toBeNull();
  });
  it('writes the badge as text, never as markup', () => {
    const evil: ShippingInfo = { ...info, methods: [{ label: '<img src=x>', cost: 1 }] };
    const el = withShipping([row()], new Map([['gsmok', evil]]));
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('.ship')?.getAttribute('title')).toContain('<img src=x>');
  });
});

describe('renderResults sections', () => {
  const pln = (rows: Row[]) => group('pln', '', rows);
  const draw = (sections: ResultSection[], toggled?: Map<Quality, boolean>) => {
    const el = document.createElement('div');
    renderResults(el, arranged(sections), names, 'netto', new Set(), new Map(), toggled);
    return el;
  };
  const secOf = (el: Element, q: string) => el.querySelector<HTMLElement>(`section.sec[data-quality="${q}"]`);

  it('draws one section per quality with its name, count and "from" price', () => {
    const el = draw([
      section('oryginal', [pln([row({ quality: 'oryginal' }), row({ quality: 'oryginal' })])], 489),
      section('zamiennik', [pln([row({ quality: 'zamiennik' })])], 89.5),
    ]);
    const secs = [...el.querySelectorAll<HTMLElement>('section.sec')];
    expect(secs.map((s) => s.dataset['quality'])).toEqual(['oryginal', 'zamiennik']);
    expect(secs.map((s) => text(s.querySelector('.sec-name')))).toEqual(['Oryginały', 'Zamienniki']);
    expect(secs.map((s) => text(s.querySelector('.sec-count')))).toEqual(['2 oferty', '1 oferta']);
    expect(secs.map((s) => text(s.querySelector('.sec-from')))).toEqual(['od 489,00 zł', 'od 89,50 zł']);
    expect(secs.map((s) => text(s.querySelector('.sec-from > strong')))).toEqual(['489,00 zł', '89,50 zł']);
    expect(secs.every((s) => s.querySelector('button.sec-head') !== null)).toBe(true);
    expect(secs.every((s) => s.dataset['open'] === 'true' && s.querySelector('button.sec-head')?.getAttribute('aria-expanded') === 'true')).toBe(true);
  });

  it('shows no "from" price when the section has none', () => {
    const el = draw([section('oryginal', [pln([row()])], null)]);
    expect(el.querySelector('.sec-from')).toBeNull();
  });

  it('words the count in Polish', () => {
    const count = (n: number) => {
      const rows = Array.from({ length: n }, () => row());
      return text(draw([section('oryginal', [pln(rows)])]).querySelector('.sec-count'));
    };
    expect([count(1), count(3), count(5), count(22)]).toEqual(['1 oferta', '3 oferty', '5 ofert', '22 oferty']);
  });

  it('collapses Używane by default while better sections have offers', () => {
    const sections = [section('oryginal', [pln([row()])]), section('uzywany', [pln([row()])])];
    const el = draw(sections);
    expect(secOf(el, 'oryginal')?.dataset['open']).toBe('true');
    expect(secOf(el, 'uzywany')?.dataset['open']).toBe('false');
    expect(sectionOpen('uzywany', sections, new Map())).toBe(false);
    expect(sectionOpen('zamiennik', [section('zamiennik', [pln([row()])]), ...sections], new Map())).toBe(true);
  });

  it('opens Używane when nothing better was found', () => {
    const sections = [section('uzywany', [pln([row()])])];
    expect(secOf(draw(sections), 'uzywany')?.dataset['open']).toBe('true');
  });

  it("follows the user's toggle over the default", () => {
    const sections = [section('oryginal', [pln([row()])]), section('uzywany', [pln([row()])])];
    const el = draw(sections, new Map<Quality, boolean>([['oryginal', false], ['uzywany', true]]));
    expect(secOf(el, 'oryginal')?.dataset['open']).toBe('false');
    expect(secOf(el, 'uzywany')?.dataset['open']).toBe('true');
    expect(secOf(el, 'uzywany')?.querySelector('tr.result')).not.toBeNull();
  });

  it('renders no rows for a closed section and says "zwinięte"', () => {
    const el = draw([section('oryginal', [pln([row()])]), section('uzywany', [pln([row(), row()])])]);
    const closed = secOf(el, 'uzywany');
    expect(closed?.querySelector('table')).toBeNull();
    expect(closed?.querySelector('tr.result')).toBeNull();
    expect(text(closed?.querySelector('.sec-count'))).toBe('2 oferty · zwinięte');
    expect(closed?.querySelector('button.sec-head')?.getAttribute('aria-expanded')).toBe('false');
  });

  const priced = (amount: number, over: Partial<Row> = {}) =>
    row({ quality: 'oryginal', price: { amount, currency: 'PLN', vatMode: 'netto', text: String(amount) }, displayAmount: amount, ...over });
  const cheapest = (el: Element) => [...el.querySelectorAll('tr.result')].map((r) => r.classList.contains('cheapest'));

  it('tags every row with the quality of its section', () => {
    const el = draw([
      section('oryginal', [pln([row({ quality: 'oryginal' }), row({ quality: 'oryginal' })])], 489),
      section('zamiennik', [pln([row({ quality: 'zamiennik' })])], 89.5),
      section('uzywany', [pln([row({ quality: 'uzywany' })])], 50),
    ], new Map<Quality, boolean>([['uzywany', true]]));
    const tags = [...el.querySelectorAll<HTMLElement>('tr.result > td.q:first-child > span.qtag')].map((n) => [n.textContent, n.dataset['quality'], n.title]);
    expect(tags).toEqual([
      ['ORG', 'oryginal', 'Oryginał'],
      ['ORG', 'oryginal', 'Oryginał'],
      ['ZAM', 'zamiennik', 'Zamiennik'],
      ['UŻY', 'uzywany', 'Używana'],
    ]);
  });

  it('marks the row whose price is the "from" price of its section, whatever the sort order', () => {
    const el = draw([section('oryginal', [pln([priced(512), priced(489), priced(529)])], 489)]);
    expect(cheapest(el)).toEqual([false, true, false]);
    // The bar says what it means when pointed at.
    expect([...el.querySelectorAll<HTMLElement>('td.q')].map((q) => q.title)).toEqual(['', 'Najtańsza w sekcji', '']);
  });

  it('marks every row that ties on the lowest price', () => {
    const el = draw([section('oryginal', [pln([priced(489), priced(489), priced(529)])], 489)]);
    expect(cheapest(el)).toEqual([true, true, false]);
  });

  it('marks nothing when the section has no "from" price', () => {
    const el = draw([section('oryginal', [pln([priced(489), priced(529)])], null)]);
    expect(el.querySelector('tr.cheapest')).toBeNull();
  });

  it('does not mark an out-of-stock row or a row outside the PLN group', () => {
    const eur = priced(100, { price: { amount: 100, currency: 'EUR', vatMode: 'nieznane', text: '€100' } });
    const el = draw([section('oryginal', [pln([priced(100, { inStock: false }), priced(489)]), group('cur:EUR', 'Ceny w EUR', [eur])], 489)]);
    expect(cheapest(el)).toEqual([false, true, false]);
  });

  it('keeps the notes after the sections', () => {
    const el = document.createElement('div');
    renderResults(el, arranged([section('oryginal', [pln([row()])])], 2, 1), names, 'netto');
    expect([...el.children].map((c) => c.tagName + '.' + c.className)).toEqual(['SECTION.sec', 'P.hidden-note', 'P.filtered-note']);
  });
});

describe('renderResults drawn again over the same container', () => {
  const again = (el: HTMLElement, rows: Row[]) =>
    renderResults(el, arranged([section('zamiennik', [group('pln', '', rows)])]), names, 'netto');
  const rowsOf = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('tr.result')];
  const a = row({ url: 'https://gsmok.pl/p/1', title: 'A' });
  const b = row({ url: 'https://gsmok.pl/p/2', title: 'B' });

  it('keeps the row of an offer that did not change, with its loaded picture', () => {
    const el = document.createElement('div');
    again(el, [row({ imageUrl: 'thumb://x/1.jpg' }), b]);
    const before = rowsOf(el);
    before[0]!.querySelector('img')!.src = 'thumb://x/1.jpg';
    again(el, [row({ imageUrl: 'thumb://x/1.jpg' }), b]);
    const after = rowsOf(el);
    expect(after).toHaveLength(2);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(after[0]!.querySelector('img')!.getAttribute('src')).toBe('thumb://x/1.jpg');
  });

  it('keeps the rows when only their order changes', () => {
    const el = document.createElement('div');
    again(el, [a, b]);
    const [first, second] = rowsOf(el);
    again(el, [b, a]);
    expect(rowsOf(el)).toEqual([second, first]);
    expect(rowsOf(el)[0]).toBe(second);
  });

  it('draws a new row for an offer whose content changed', () => {
    const el = document.createElement('div');
    again(el, [a, b]);
    const [first, second] = rowsOf(el);
    again(el, [a, { ...b, displayAmount: 99, price: { ...b.price, amount: 99 } }]);
    expect(rowsOf(el)[0]).toBe(first);
    expect(rowsOf(el)[1]).not.toBe(second);
    expect(text(rowsOf(el)[1]!.querySelector('td.price'))).toContain('99,00');
  });

  it('gives two offers with the same store and address a row each', () => {
    const el = document.createElement('div');
    again(el, [a, a]);
    again(el, [a, a]);
    const rows = rowsOf(el);
    expect(rows).toHaveLength(2);
    expect(rows[0]).not.toBe(rows[1]);
  });

  it('does not take a fading copy for the offer itself', () => {
    const el = document.createElement('div');
    again(el, [a]);
    const ghost = document.createElement('table');
    ghost.className = 'sheet ghost';
    ghost.append(rowsOf(el)[0]!.cloneNode(true));
    el.append(ghost);
    const real = rowsOf(el)[0];
    again(el, [a]);
    expect(rowsOf(el)).toEqual([real]);
  });
});
