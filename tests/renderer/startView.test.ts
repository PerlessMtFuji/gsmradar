// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type { StoreInfo } from '../../src/shared/api';
import { firstSearchHint, renderLoginCard, renderPicker, storeNote, type LoginRow } from '../../src/renderer/startView';

const store = (id: string, extra: Partial<StoreInfo> = {}): StoreInfo => ({
  id,
  name: id,
  userAdded: false,
  supported: true,
  overridesSupported: false,
  currency: 'PLN',
  ...extra,
});
const row = (id: string, extra: Partial<LoginRow> = {}): LoginRow => ({ id, name: id, pricesNeedLogin: false, opened: false, ...extra });

let box: HTMLElement;
beforeEach(() => {
  document.body.innerHTML = '';
  box = document.createElement('div');
  document.body.append(box);
});
const q = <T extends Element = HTMLElement>(sel: string): T => box.querySelector<T>(sel) as T;
const text = (sel: string): string => q(sel).textContent ?? '';
const values = (): string[] => [...box.querySelectorAll<HTMLInputElement>('input[name=start-store]')].map((i) => i.value);
const two = [store('a'), store('b')];

describe('storeNote', () => {
  it('notes only the exceptions, login before currency', () => {
    expect(storeNote(store('a'))).toBeNull();
    expect(storeNote(store('a', { currency: 'EUR' }))).toBe('ceny w euro');
    expect(storeNote(store('a', { currency: 'USD' }))).toBe('ceny w dolarach');
    expect(storeNote(store('a', { currency: 'GBP' }))).toBe('ceny w funtach');
    expect(storeNote(store('a', { currency: 'EUR', pricesNeedLogin: true }))).toBe('ceny tylko po zalogowaniu');
  });
});

describe('renderPicker', () => {
  it('lists the stores by name, nothing ticked, done disabled', () => {
    renderPicker(box, [store('tkom.pl'), store('GSMOK'), store('a-parts.shop')], new Set(), false);
    expect(values()).toEqual(['a-parts.shop', 'GSMOK', 'tkom.pl']);
    expect(box.querySelectorAll('input:checked')).toHaveLength(0);
    expect(q<HTMLButtonElement>('.start-done').disabled).toBe(true);
    expect(q('.store-count').textContent).toBe('wybrano 0 z 3');
    expect(q('.start-all').textContent).toBe('Zaznacz wszystkie');
    expect(q('.start-lead').getAttribute('role')).toBe('status');
    expect(text('.start-lead')).toBe('Program przeszuka tylko te, które zaznaczysz. Na początek nie musisz się nigdzie logować.');
  });
  it('keeps the same checkboxes, and the focus, when drawn again', () => {
    renderPicker(box, two, new Set(), false);
    const first = q<HTMLInputElement>('input[name=start-store]');
    first.focus();
    renderPicker(box, two, new Set([first.value]), false);
    expect(q('input[name=start-store]')).toBe(first);
    expect(document.activeElement).toBe(first);
    expect(first.checked).toBe(true);
  });
  it('refreshes count, toggle label, lead and done in place', () => {
    renderPicker(box, two, new Set(), true);
    renderPicker(box, two, new Set(['a']), false);
    expect(text('.store-count')).toBe('wybrano 1 z 2');
    expect(q<HTMLButtonElement>('.start-done').disabled).toBe(false);
    expect(q('.start-lead').classList.contains('start-ask')).toBe(false);
    expect(text('.start-lead')).toMatch(/^Program przeszuka/);
    renderPicker(box, two, new Set(['a', 'b']), false);
    expect(text('.start-all')).toBe('Odznacz wszystkie');
    renderPicker(box, two, new Set(['a']), false);
    expect(text('.start-all')).toBe('Zaznacz wszystkie');
  });
  it('asks for a store in place of the usual sentence', () => {
    renderPicker(box, two, new Set(), true);
    expect(q('.start-lead').textContent).toBe('Zaznacz co najmniej jedną hurtownię.');
    expect(q('.start-lead').classList.contains('start-ask')).toBe(true);
  });
  it('rebuilds when anything shown about a store changes, and puts focus back', () => {
    renderPicker(box, two, new Set(['b']), false);
    const section = q('.start-picker');
    q<HTMLInputElement>('input[value=b]').focus();
    renderPicker(box, [store('a'), store('b', { currency: 'EUR' })], new Set(['b']), false);
    expect(q('.start-picker')).not.toBe(section);
    expect(document.activeElement).toBe(q('input[value=b]'));
    expect(box.querySelectorAll('.start-note')).toHaveLength(1);
    q<HTMLButtonElement>('.start-all').focus();
    renderPicker(box, [store('a'), store('b', { name: 'B' })], new Set(['b']), false);
    expect(document.activeElement).toBe(q('.start-all'));
  });
  it('separates the note from the name, for the accessible name of the checkbox', () => {
    renderPicker(box, [store('a', { name: 'GSMOK', currency: 'EUR' })], new Set(), false);
    expect(text('label.start-store').trim()).toBe('GSMOK ceny w euro');
  });
  it('writes the sentence only when it changes, so screen readers do not repeat it', () => {
    renderPicker(box, two, new Set(), false);
    const sentence = q('.start-lead').firstChild;
    renderPicker(box, two, new Set(['a']), false);
    expect(q('.start-lead').firstChild).toBe(sentence);
    renderPicker(box, two, new Set(), true);
    expect(q('.start-lead').firstChild).not.toBe(sentence);
  });
  it('names the group of checkboxes by the heading', () => {
    renderPicker(box, two, new Set(), false);
    const group = q('.start-stores');
    expect(group.getAttribute('role')).toBe('group');
    expect(document.getElementById(group.getAttribute('aria-labelledby')!)).toBe(q('h2'));
  });
  it('writes names as text and marks own stores', () => {
    renderPicker(box, [store('x', { name: '<b>x</b>', userAdded: true, supported: false })], new Set(), false);
    expect(box.querySelector('b')).toBeNull();
    expect(text('.own-store')).toBe('własna');
  });
});

describe('firstSearchHint', () => {
  it('offers two real examples', () => {
    expect([...firstSearchHint().querySelectorAll<HTMLElement>('.start-example')].map((b) => b.dataset['query'])).toEqual([
      'lcd iphone 13',
      'bateria samsung a52',
    ]);
  });
});

describe('renderLoginCard', () => {
  it('words the card by what it holds', () => {
    renderLoginCard(box, [row('ccsonline', { pricesNeedLogin: true }), row('gsmok', { opened: true })], true);
    expect(text('.start-login[data-store-id=ccsonline]')).toContain('bez konta nie pokazuje cen');
    expect(text('.start-login[data-store-id=gsmok]')).toContain('zaloguj się w jej oknie, potem wyszukaj jeszcze raz');
    expect(q('button.start-login-open[data-store-id=gsmok]').getAttribute('aria-label')).toBe('Zaloguj: gsmok');
    expect(text('.start-unchecked')).toMatch(/^W pozostałych hurtowniach/);
    expect(text('.start-hide')).toBe('Nie teraz');
    expect(box.textContent).toContain('Na razie widzisz ceny dla gościa.');
    renderLoginCard(box, [], true);
    expect(box.hidden).toBe(false);
    expect(box.textContent).not.toContain('Na razie widzisz');
    expect(text('.start-unchecked')).toMatch(/^W Twoich hurtowniach/);
    expect(text('.start-hide')).toBe('Schowaj');
    renderLoginCard(box, [], false);
    expect(box.hidden).toBe(true);
  });
  it('keeps its elements when drawn again with nothing changed, and comes back after it was hidden', () => {
    renderLoginCard(box, [row('a')], false);
    const button = q('.start-login-open');
    renderLoginCard(box, [row('a')], false);
    expect(q('.start-login-open')).toBe(button);
    renderLoginCard(box, [row('a', { opened: true })], false);
    expect(text('.start-login')).toContain('zaloguj się w jej oknie');
    renderLoginCard(box, [], false);
    renderLoginCard(box, [row('a', { opened: true })], false);
    expect([box.hidden, box.querySelectorAll('.start-login').length]).toEqual([false, 1]);
  });
  it("describes a row's button by its notes, whatever the store's id", () => {
    renderLoginCard(box, [row('u a"b', { pricesNeedLogin: true, opened: true }), row('b', { opened: true }), row('c')], false);
    const described = [...box.querySelectorAll('.start-login-open')].map((b) =>
      b.getAttribute('aria-describedby')?.split(' ').map((id) => document.getElementById(id)?.textContent),
    );
    expect(described).toEqual([
      ['bez konta nie pokazuje cen', 'zaloguj się w jej oknie, potem wyszukaj jeszcze raz'],
      ['zaloguj się w jej oknie, potem wyszukaj jeszcze raz'],
      undefined,
    ]);
    const ids = [...box.querySelectorAll('[id]')].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
