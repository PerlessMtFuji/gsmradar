// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderResults, renderStatusBar, sectionOpen } from '../../src/renderer/view';
import type { Arranged, ResultGroup, ResultSection, Row } from '../../src/shared/arrange';
import type { ShippingInfo } from '../../src/shared/shipping';
import type { Quality, StoreStatus } from '../../src/shared/types';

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
    quality: 'nieznana',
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
  hidden: { notMatching, filtered },
  facets: { colors: {} },
});
/** One 'nieznana' section holding the groups; most tests only care about rows. */
const render = (groups: ResultGroup[], notMatching = 0, filtered = 0) => {
  const el = document.createElement('div');
  renderResults(el, arranged(groups.length ? [section('nieznana', groups)] : [], notMatching, filtered), names, 'netto');
  return el;
};
const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('renderResults', () => {
  it('shows a product title as text, never as markup', () => {
    const title = '<img src=x onerror=alert(1)> LCD & iPhone';
    const el = render([group('pln', '', [row({ title })])]);
    expect(el.querySelector('td.title img')).toBeNull();
    expect(el.textContent).toContain(title);
  });

  it('shows store name, title, price with VAT mode and availability', () => {
    const cells = [...render([group('pln', '', [row()])]).querySelectorAll('tbody tr.result td')].map(text);
    expect(cells).toEqual(['', 'LCD iPhone 13', 'GSMOK', 'Dostępny', '129,00 zł netto']);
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
  });

  it('falls back to a stock word when the shop gives no availability text', () => {
    const el = render([group('pln', '', [row({ availabilityText: '', inStock: false }), row({ availabilityText: '', inStock: null })])]);
    expect([...el.querySelectorAll('td.availability')].map(text)).toEqual(['brak', '—']);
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
    renderResults(el, arranged([section('nieznana', [group('pln', '', [row(), row()])])]), names, 'netto');
    renderResults(el, arranged([section('nieznana', [group('pln', '', [row()])])]), names, 'netto');
    expect(el.querySelectorAll('tr.result').length).toBe(1);
  });

  it('has a visually hidden header row', () => {
    const el = render([group('pln', '', [row()])]);
    expect(el.querySelector('table.sheet thead')?.classList.contains('vh')).toBe(true);
    expect([...el.querySelectorAll('thead th')].map(text)).toEqual(['', 'Nazwa', 'Hurtownia', 'Dostępność', 'Cena']);
  });

  it('spans group headings over all five columns', () => {
    const el = render([group('no-price', 'Bez odczytanej ceny', [row()])]);
    expect(el.querySelector<HTMLTableCellElement>('tr.group-heading td')?.colSpan).toBe(5);
  });

  it('leaves the thumbnail source for later and only stores where it comes from', () => {
    const el = render([group('pln', '', [row({ imageUrl: 'thumb://t/abc' })])]);
    const img = el.querySelector<HTMLImageElement>('td.thumb img');
    expect(img?.dataset['thumb']).toBe('thumb://t/abc');
    expect(img?.hasAttribute('src')).toBe(false);
    expect(img?.getAttribute('width')).toBe('56');
    expect(img?.getAttribute('height')).toBe('56');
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
    renderResults(el, arranged([section('nieznana', [group('pln', '', [row(), own])])]), new Map([...names, ['u-nowa-pl', 'Nowa']]), 'netto', new Set(['u-nowa-pl']));
    const [builtIn, user] = [...el.querySelectorAll('tr.result td.store')];
    expect(builtIn?.querySelector('.own-store')).toBeNull();
    expect(user?.querySelector('.own-store')?.textContent).toBe('własna');
    expect(user?.firstChild?.textContent).toBe('Nowa');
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
    renderResults(el, arranged([section('nieznana', [group('pln', '', rows)])]), names, 'netto', new Set(), shipping);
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

  it('collapses Używane and nierozpoznana by default while better sections have offers', () => {
    const sections = [
      section('oryginal', [pln([row()])]),
      section('uzywany', [pln([row()])]),
      section('nieznana', [pln([row()])]),
    ];
    const el = draw(sections);
    expect(secOf(el, 'oryginal')?.dataset['open']).toBe('true');
    expect(secOf(el, 'uzywany')?.dataset['open']).toBe('false');
    expect(secOf(el, 'nieznana')?.dataset['open']).toBe('false');
    expect(sectionOpen('uzywany', sections, new Map())).toBe(false);
    expect(sectionOpen('zamiennik', [section('zamiennik', [pln([row()])]), ...sections], new Map())).toBe(true);
  });

  it('opens every section when only unknown quality was found', () => {
    const sections = [section('uzywany', [pln([row()])]), section('nieznana', [pln([row()])])];
    const el = draw(sections);
    expect([...el.querySelectorAll<HTMLElement>('section.sec')].map((s) => s.dataset['open'])).toEqual(['true', 'true']);
    expect(sectionOpen('nieznana', sections, new Map())).toBe(true);
  });

  it("follows the user's toggle over the default", () => {
    const sections = [section('oryginal', [pln([row()])]), section('nieznana', [pln([row()])])];
    const el = draw(sections, new Map<Quality, boolean>([['oryginal', false], ['nieznana', true]]));
    expect(secOf(el, 'oryginal')?.dataset['open']).toBe('false');
    expect(secOf(el, 'nieznana')?.dataset['open']).toBe('true');
    expect(secOf(el, 'nieznana')?.querySelector('tr.result')).not.toBeNull();
  });

  it('renders no rows for a closed section and says "zwinięte"', () => {
    const el = draw([section('oryginal', [pln([row()])]), section('uzywany', [pln([row(), row()])])]);
    const closed = secOf(el, 'uzywany');
    expect(closed?.querySelector('table')).toBeNull();
    expect(closed?.querySelector('tr.result')).toBeNull();
    expect(text(closed?.querySelector('.sec-count'))).toBe('2 oferty · zwinięte');
    expect(closed?.querySelector('button.sec-head')?.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps the notes after the sections', () => {
    const el = document.createElement('div');
    renderResults(el, arranged([section('oryginal', [pln([row()])])], 2, 1), names, 'netto');
    expect([...el.children].map((c) => c.tagName + '.' + c.className)).toEqual(['SECTION.sec', 'P.hidden-note', 'P.filtered-note']);
  });
});

describe('renderStatusBar', () => {
  it('shows each store with its status label', () => {
    const el = document.createElement('div');
    const statuses = new Map<string, StoreStatus>([
      ['gsmok', { kind: 'ok', count: 12, guest: false }],
      ['ccs', { kind: 'login' }],
    ]);
    renderStatusBar(el, [{ id: 'gsmok', name: 'GSMOK' }, { id: 'ccs', name: 'CCS' }, { id: 'new', name: 'Nowa' }], statuses);
    const chips = [...el.querySelectorAll<HTMLElement>('button.store')];
    expect(chips.map(text)).toEqual(['GSMOK ✓ 12', 'CCS zaloguj', 'Nowa']);
    expect(chips.map((c) => c.dataset['storeId'])).toEqual(['gsmok', 'ccs', 'new']);
    expect(chips.map((c) => c.dataset['status'])).toEqual(['ok', 'login', 'idle']);
  });

  it('marks a store added by the user as its own, and only that one', () => {
    const el = document.createElement('div');
    const statuses = new Map<string, StoreStatus>([['u-nowa-pl', { kind: 'ok', count: 3, guest: true }]]);
    renderStatusBar(
      el,
      [
        { id: 'gsmok', name: 'GSMOK', userAdded: false },
        { id: 'u-nowa-pl', name: 'Nowa', userAdded: true },
      ],
      statuses,
    );
    const [builtIn, own] = [...el.querySelectorAll<HTMLElement>('button.store')];
    expect(builtIn?.querySelector('.own-store')).toBeNull();
    expect(own?.querySelector('.own-store')?.textContent).toBe('własna');
    expect(own?.querySelector('.store-name')?.textContent).toBe('Nowa');
    expect(own?.querySelector('.store-status')).not.toBeNull();
  });

  it('words a doubtful reading of a supported store as a change of its page', () => {
    const el = document.createElement('div');
    const statuses = new Map<string, StoreStatus>([
      ['u-hurt-pl', { kind: 'ok', count: 3, guest: false, priceDoubt: true }],
      ['u-nowa-pl', { kind: 'ok', count: 3, guest: false, priceDoubt: true }],
    ]);
    renderStatusBar(
      el,
      [
        { id: 'u-hurt-pl', name: 'Hurt', userAdded: false, supported: true },
        { id: 'u-nowa-pl', name: 'Nowa', userAdded: true },
      ],
      statuses,
    );
    const [sup, own] = [...el.querySelectorAll<HTMLElement>('.store-status')];
    expect(sup?.textContent).toBe('✓ 3 · odczyt niepewny — hurtownia zmieniła stronę');
    expect(own?.textContent).toBe('✓ 3 · odczyt cen niepewny — naucz od nowa');
  });
});
