// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderResults, renderStatusBar } from '../../src/renderer/view';
import type { Arranged, ResultGroup, Row } from '../../src/shared/arrange';
import type { StoreStatus } from '../../src/shared/types';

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
const facets: Arranged['facets'] = { quality: { oryginal: 0, uzywany: 0, zamiennik: 0, nieznana: 0 }, colors: {} };
const arranged = (groups: ResultGroup[], notMatching = 0, filtered = 0): Arranged => ({
  groups,
  hidden: { notMatching, filtered },
  facets,
});
const render = (groups: ResultGroup[], notMatching = 0, filtered = 0) => {
  const el = document.createElement('div');
  renderResults(el, arranged(groups, notMatching, filtered), names, 'netto');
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
    expect(cells).toEqual(['', 'GSMOK', 'LCD iPhone 13', '129,00 zł netto', 'Dostępny']);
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
    renderResults(el, arranged([group('pln', '', [row(), row()])]), names, 'netto');
    renderResults(el, arranged([group('pln', '', [row()])]), names, 'netto');
    expect(el.querySelectorAll('tr.result').length).toBe(1);
  });

  it('has a thumbnail column before the store', () => {
    const el = render([group('pln', '', [row()])]);
    expect([...el.querySelectorAll('thead th')].map(text)).toEqual(['', 'Hurtownia', 'Nazwa', 'Cena', 'Dostępność']);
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

  it('puts a quality badge before the title', () => {
    const el = render([group('pln', '', [row({ quality: 'oryginal' })])]);
    const badge = el.querySelector('td.title .badge.badge-oryginal');
    expect(text(badge)).toBe('ORYG');
    expect(el.querySelector('td.title')?.firstElementChild).toBe(badge);
  });

  it('shows no badge when the quality is unknown', () => {
    expect(render([group('pln', '', [row()])]).querySelector('.badge')).toBeNull();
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
    renderResults(el, arranged([group('pln', '', [row(), own])]), new Map([...names, ['u-nowa-pl', 'Nowa']]), 'netto', new Set(['u-nowa-pl']));
    const [builtIn, user] = [...el.querySelectorAll('tr.result td.store')];
    expect(builtIn?.querySelector('.own-store')).toBeNull();
    expect(user?.querySelector('.own-store')?.textContent).toBe('własna');
    expect(user?.firstChild?.textContent).toBe('Nowa');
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
});
