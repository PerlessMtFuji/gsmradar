// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSettings, renderSettings, renderDiagnosticsLine, renderUpdateLine, showTab, tabAfterKey, toggleActions } from '../../src/renderer/settingsView';
import type { StoreInfo } from '../../src/shared/api';
import type { ShippingInfo } from '../../src/shared/shipping';
import { DEFAULT_SETTINGS, type Settings } from '../../src/shared/types';

const stores: StoreInfo[] = [
  { id: 'gsmok', name: 'GSMOK', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false },
  { id: 'marcell', name: 'Mar-Cell', userAdded: false, currency: 'PLN', supported: false, overridesSupported: false },
];
const withOwn: StoreInfo[] = [...stores, { id: 'u-nowa-pl', name: '<b>Nowa</b>', userAdded: true, currency: 'PLN', supported: false, overridesSupported: false }];
const settings: Settings = { ...DEFAULT_SETTINGS, enabledStores: ['gsmok'], timeoutMs: 20000, compareVat: 'brutto' };

function panel(): HTMLElement {
  const el = document.createElement('section');
  renderSettings(el, stores, settings);
  return el;
}
const box = (el: HTMLElement, id: string) => el.querySelector<HTMLInputElement>(`input[type=checkbox][value="${id}"]`);

describe('renderSettings', () => {
  it('puts the way back to the results first in the panel', () => {
    const first = panel().querySelector('button');
    expect(first?.matches('button.close-settings')).toBe(true);
    expect(first?.textContent).toBe('Wróć do wyników');
  });
  it('names the store list and counts the selected stores, without ids it does not know', () => {
    const el = document.createElement('section');
    renderSettings(el, stores, { ...settings, enabledStores: ['zzz', 'gsmok'] });
    expect(el.querySelector('fieldset legend')?.textContent).toBe('Hurtownie do przeszukiwania');
    expect(el.querySelector('.store-count')?.textContent).toBe('wybrano 1 z 2');
  });
  it('offers to tick every store, or to untick them all once all are ticked', () => {
    const el = document.createElement('section');
    renderSettings(el, stores, settings);
    expect(el.querySelector('button.toggle-all-stores')?.textContent).toBe('Zaznacz wszystkie');
    renderSettings(el, stores, { ...settings, enabledStores: ['gsmok', 'marcell'] });
    expect(el.querySelector('button.toggle-all-stores')?.textContent).toBe('Odznacz wszystkie');
  });
  it('lets the user log out of every store, also one that is not ticked, and says that unticking does not', () => {
    const el = panel();
    expect([...el.querySelectorAll('button.log-out')].map((b) => b.getAttribute('aria-label'))).toEqual(['Wyloguj: GSMOK', 'Wyloguj: Mar-Cell']);
    expect(el.querySelector('button.log-out-all')?.textContent).toBe('Wyloguj ze wszystkich');
    expect(el.querySelector('.store-foot .set-note')?.textContent).toBe('Odznaczenie hurtowni nie wylogowuje z niej.');
    renderSettings(el, [], settings);
    expect(el.querySelector('.log-out-all, .store-note')).toBeNull();
  });
  it('ticks no store when the user has selected none', () => {
    const el = document.createElement('section');
    renderSettings(el, stores, DEFAULT_SETTINGS);
    expect([...el.querySelectorAll<HTMLInputElement>('input[name=store]')].map((b) => b.checked)).toEqual([false, false]);
    expect(el.querySelector('.store-count')?.textContent).toBe('wybrano 0 z 2');
  });
  it('shows a checkbox per store, ticked when the user selected the store', () => {
    const el = panel();
    expect(box(el, 'gsmok')?.checked).toBe(true);
    expect(box(el, 'marcell')?.checked).toBe(false);
    expect(box(el, 'gsmok')?.closest('label')?.textContent).toContain('GSMOK');
  });
  it('shows the timeout in seconds', () => {
    expect(panel().querySelector<HTMLInputElement>('input[name=timeout]')?.value).toBe('20');
  });
  it('selects the compared VAT mode', () => {
    expect(panel().querySelector<HTMLInputElement>('input[name=compareVat]:checked')?.value).toBe('brutto');
  });
  it('has the synonym editor in a part of its own when given the lexicon', () => {
    const el = document.createElement('section');
    renderSettings(el, stores, settings, { synonyms: [['lcd', 'ekran']], variants: ['pro'] });
    const legends = [...el.querySelectorAll('fieldset.lexicon legend')].map((l) => l.textContent);
    expect(legends).toEqual(['Synonimy', 'Warianty modelu']);
    expect(el.querySelectorAll('[data-part=lexicon] > fieldset.lexicon').length).toBe(2);
    expect(el.querySelector('button.edit-lexicon')).toBeNull();
  });
});

describe('renderSettings with supported stores', () => {
  const sup: StoreInfo = { id: 'u-hurt-pl', name: 'Hurt', userAdded: false, currency: 'PLN', supported: true, overridesSupported: false };
  const replaced: StoreInfo = { ...sup, id: 'u-inna-pl', name: 'Inna', userAdded: true, supported: false, overridesSupported: true };
  function supPanel(): HTMLElement {
    const el = document.createElement('section');
    renderSettings(el, [...stores, sup, replaced], { ...settings, enabledStores: ['gsmok', 'u-hurt-pl'] });
    return el;
  }
  it('a supported store has re-teach but no remove button and no marker', () => {
    const el = supPanel();
    const entry = box(el, 'u-hurt-pl')!.closest('.store-entry')!;
    expect(entry.querySelector('button.reteach-store')?.textContent).toBe('Naucz od nowa');
    expect(entry.querySelector('button.remove-store')).toBeNull();
    expect(entry.querySelector('.own-store')).toBeNull();
    expect(box(el, 'u-hurt-pl')?.checked).toBe(true);
  });
  it('a supported store replaced by the user has the marker, re-teach and remove', () => {
    const entry = box(supPanel(), 'u-inna-pl')!.closest('.store-entry')!;
    expect(entry.querySelector('.own-store')?.textContent).toBe('własna');
    expect(entry.querySelector('button.reteach-store')).not.toBeNull();
    expect(entry.querySelector('button.remove-store')?.textContent).toBe('Usuń');
  });
});

describe('renderSettings with a store added by the user', () => {
  function ownPanel(): HTMLElement {
    const el = document.createElement('section');
    renderSettings(el, withOwn, settings);
    return el;
  }
  const storeSet = (el: HTMLElement) => el.querySelector('fieldset')!;

  it('marks the own store and offers to re-teach and remove it', () => {
    const el = ownPanel();
    const reteach = el.querySelectorAll<HTMLButtonElement>('button.reteach-store');
    const remove = el.querySelectorAll<HTMLButtonElement>('button.remove-store');
    expect([...reteach].map((b) => [b.dataset['storeId'], b.textContent])).toEqual([['u-nowa-pl', 'Naucz od nowa']]);
    expect([...remove].map((b) => [b.dataset['storeId'], b.textContent])).toEqual([['u-nowa-pl', 'Usuń']]);
    expect(storeSet(el).querySelectorAll('.own-store').length).toBe(1);
    expect(storeSet(el).querySelector('.own-store')?.textContent).toBe('własna');
    expect(box(el, 'u-nowa-pl')?.closest('label')?.querySelector('.own-store')).not.toBeNull();
  });

  it('shows the name as text, never as markup', () => {
    const label = box(ownPanel(), 'u-nowa-pl')!.closest('label')!;
    expect(label.querySelector('b')).toBeNull();
    expect(label.textContent).toContain('<b>Nowa</b>');
  });

  it('keeps the buttons outside the checkbox label, so a click does not toggle it', () => {
    const el = ownPanel();
    for (const b of el.querySelectorAll('.store-entry button')) expect(b.closest('label')).toBeNull();
  });

  it('gives built-in stores only the checkbox and the way to log out', () => {
    const el = ownPanel();
    for (const id of ['gsmok', 'marcell']) {
      expect([...el.querySelectorAll(`[data-store-id="${id}"]`)].map((b) => b.textContent)).toEqual(['Wyloguj']);
      expect(box(el, id)?.closest('label')?.querySelector('.own-store')).toBeNull();
    }
  });

  it('offers to add a store above the list, also when there is none', () => {
    expect(storeSet(ownPanel()).querySelector('.store-head > button.add-store')?.textContent).toBe('Dodaj hurtownię');
    const el = document.createElement('section');
    renderSettings(el, [], settings);
    expect(el.querySelector('button.add-store')).not.toBeNull();
  });

  it('reads the settings back as before', () => {
    const el = ownPanel();
    expect(readSettings(el, settings).enabledStores).toEqual(['gsmok']);
    box(el, 'u-nowa-pl')!.checked = true;
    expect(readSettings(el, settings).enabledStores).toEqual(['gsmok', 'u-nowa-pl']);
  });
});

describe('readSettings', () => {
  it('reads back what was rendered', () => {
    expect(readSettings(panel(), settings)).toEqual(settings);
  });
  it('reflects the changes made in the panel', () => {
    const el = panel();
    box(el, 'gsmok')!.checked = false;
    box(el, 'marcell')!.checked = true;
    el.querySelector<HTMLInputElement>('input[name=timeout]')!.value = '30';
    el.querySelector<HTMLInputElement>('input[name=compareVat][value=netto]')!.checked = true;
    expect(readSettings(el, settings)).toEqual({ ...settings, enabledStores: ['marcell'], timeoutMs: 30000, compareVat: 'netto' });
  });
  it('lists the selected stores in the order of the panel and forgets ids the program no longer knows', () => {
    const el = document.createElement('section');
    const base = { ...settings, enabledStores: ['zzz', 'marcell', 'gsmok'] };
    renderSettings(el, stores, base);
    expect(readSettings(el, base).enabledStores).toEqual(['gsmok', 'marcell']);
  });
  it('keeps a typed timeout within 5–60 s and survives rubbish', () => {
    const el = panel();
    const timeout = el.querySelector<HTMLInputElement>('input[name=timeout]')!;
    timeout.value = '2';
    expect(readSettings(el, settings).timeoutMs).toBe(5000);
    timeout.value = '600';
    expect(readSettings(el, settings).timeoutMs).toBe(60000);
    timeout.value = '';
    expect(readSettings(el, settings).timeoutMs).toBe(15000);
  });
  it('keeps the remembered sort, which the panel does not show', () => {
    const el = panel();
    el.querySelector<HTMLInputElement>('input[name=compareVat][value=netto]')!.checked = true;
    const read = readSettings(el, { ...DEFAULT_SETTINGS, sort: 'title' });
    expect(read.compareVat).toBe('netto');
    expect(read.sort).toBe('title');
  });
});

describe('shipping fields', () => {
  const info: ShippingInfo = {
    currency: 'PLN',
    vat: 'brutto',
    freeFrom: 300,
    methods: [{ label: 'kurier', cost: 9.99 }],
    checkedAt: '2026-12-01',
    sourceUrl: 'https://gsmok.pl/dostawa',
  };
  const shipStores = [{ ...stores[0]!, shipping: info }, stores[1]!];
  const fields = (el: HTMLElement, id: string) => ({
    free: el.querySelector<HTMLInputElement>(`input[name=shipFreeFrom][data-ship-store="${id}"]`)!,
    cost: el.querySelector<HTMLInputElement>(`input[name=shipCost][data-ship-store="${id}"]`)!,
  });
  const both: Settings = { ...settings, enabledStores: ['gsmok', 'marcell'] };
  const shipPanel = (overrides: Settings['shippingOverrides'] = {}) => {
    const el = document.createElement('section');
    renderSettings(el, shipStores, { ...both, shippingOverrides: overrides });
    return el;
  };
  afterEach(() => vi.useRealTimers());

  it('gives every store two decimal text fields with their labels', () => {
    const el = shipPanel();
    for (const id of ['gsmok', 'marcell']) {
      const f = fields(el, id);
      expect(f.free.inputMode).toBe('decimal');
      expect(f.cost.inputMode).toBe('decimal');
      expect(f.free.closest('label')?.textContent).toContain('Darmowa wysyłka od');
      expect(f.cost.closest('label')?.textContent).toContain('Koszt wysyłki');
    }
  });
  it('leaves the fields empty with the program data as placeholder when the user has no entry', () => {
    const f = fields(shipPanel(), 'gsmok');
    expect([f.free.value, f.cost.value]).toEqual(['', '']);
    expect([f.free.placeholder, f.cost.placeholder]).toEqual(['300', '9,99']);
    const none = fields(shipPanel(), 'marcell');
    expect([none.free.placeholder, none.cost.placeholder]).toEqual(['', '']);
  });
  it('shows the placeholders as brutto and from the cheapest method', () => {
    const net: ShippingInfo = { ...info, vat: 'netto', freeFrom: 100, methods: [{ label: 'a', cost: 20 }, { label: 'b', cost: 10 }] };
    const el = document.createElement('section');
    renderSettings(el, [{ ...stores[0]!, shipping: net }, { ...stores[1]!, currency: 'EUR', shipping: { ...net, currency: 'EUR' } }], both);
    const pln = fields(el, 'gsmok');
    expect([pln.free.placeholder, pln.cost.placeholder]).toEqual(['123', '12,3']);
    const eur = fields(el, 'marcell');
    expect([eur.free.placeholder, eur.cost.placeholder]).toEqual(['123', '12,3']);
  });
  it('fills the fields from the user entry', () => {
    const f = fields(shipPanel({ gsmok: { freeFrom: 250.5, cost: 12, setAt: '2026-11-02' } }), 'gsmok');
    expect([f.free.value, f.cost.value]).toEqual(['250,5', '12']);
    const g = fields(shipPanel({ gsmok: { freeFrom: null, cost: 12, setAt: '2026-11-02' } }), 'gsmok');
    expect(g.free.value).toBe('');
  });
  it('reads no entry when both fields are empty, and drops an existing one', () => {
    expect(readSettings(shipPanel(), settings).shippingOverrides).toEqual({});
    const el = shipPanel({ gsmok: { freeFrom: null, cost: 12, setAt: '2026-11-02' } });
    const f = fields(el, 'gsmok');
    f.cost.value = '';
    expect(readSettings(el, settings).shippingOverrides).toEqual({});
  });
  it('reads an entry dated today, accepting a comma', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 10, 12));
    const el = shipPanel();
    const f = fields(el, 'marcell');
    f.cost.value = '14,5';
    f.free.value = '200';
    expect(readSettings(el, settings).shippingOverrides).toEqual({ marcell: { freeFrom: 200, cost: 14.5, setAt: '2026-12-10' } });
  });
  it('treats an empty threshold as none, and needs a cost', () => {
    const el = shipPanel();
    const f = fields(el, 'marcell');
    f.cost.value = '10';
    expect(readSettings(el, settings).shippingOverrides['marcell']?.freeFrom).toBeNull();
    f.cost.value = '';
    f.free.value = '200';
    expect(readSettings(el, settings).shippingOverrides).toEqual({});
  });
  it('takes the cost from its placeholder when only a threshold is typed', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 10, 12));
    const el = shipPanel();
    fields(el, 'gsmok').free.value = '200';
    expect(readSettings(el, settings).shippingOverrides).toEqual({ gsmok: { freeFrom: 200, cost: 9.99, setAt: '2026-12-10' } });
    // Without a threshold the placeholder alone is not an entry.
    fields(el, 'gsmok').free.value = '';
    expect(readSettings(el, settings).shippingOverrides).toEqual({});
  });
  it('ignores a non-numeric field', () => {
    const el = shipPanel();
    const f = fields(el, 'marcell');
    f.cost.value = '10';
    f.free.value = 'abc';
    expect(readSettings(el, settings).shippingOverrides['marcell']?.freeFrom).toBeNull();
    f.cost.value = 'abc';
    expect(readSettings(el, settings).shippingOverrides).toEqual({});
  });
  it('keeps the original date when the values did not change', () => {
    const old = { freeFrom: 250, cost: 12, setAt: '2026-11-02' };
    const el = shipPanel({ gsmok: old });
    expect(readSettings(el, { ...settings, shippingOverrides: { gsmok: old } }).shippingOverrides).toEqual({ gsmok: old });
  });
  it('asks for shipping only of the selected stores, and keeps what was typed for the others', () => {
    const old = { freeFrom: null, cost: 5, setAt: '2026-11-02' };
    const base: Settings = { ...settings, enabledStores: ['gsmok'], shippingOverrides: { marcell: old } };
    const el = document.createElement('section');
    renderSettings(el, shipStores, base);
    expect([...el.querySelectorAll<HTMLInputElement>('input[name=shipCost]')].map((f) => f.dataset['shipStore'])).toEqual(['gsmok']);
    expect(readSettings(el, base).shippingOverrides).toEqual({ marcell: old });
  });
  it('keeps entries of stores the panel does not list', () => {
    const old = { freeFrom: null, cost: 5, setAt: '2026-11-02' };
    expect(readSettings(shipPanel(), { ...settings, shippingOverrides: { gone: old } }).shippingOverrides).toEqual({ gone: old });
  });
});

describe('where offers open', () => {
  const box = (el: HTMLElement) => el.querySelector<HTMLInputElement>('input[type=checkbox][name=openOffersInBrowser]')!;

  it('offers the choice, ticked by default, under its own label', () => {
    const el = panel();
    expect(box(el).checked).toBe(true);
    expect(box(el).closest('label')?.textContent?.trim()).toBe('Otwieraj oferty w mojej przeglądarce');
  });

  it('shows and reads back a switched-off choice', () => {
    const el = document.createElement('section');
    renderSettings(el, stores, { ...settings, openOffersInBrowser: false });
    expect(box(el).checked).toBe(false);
    expect(readSettings(el, settings).openOffersInBrowser).toBe(false);
    box(el).checked = true;
    expect(readSettings(el, settings).openOffersInBrowser).toBe(true);
  });
});

describe('parts of the settings', () => {
  const lexicon = { synonyms: [['lcd', 'ekran']], variants: ['pro'] };
  const draw = (el = document.createElement('section')): HTMLElement => {
    renderSettings(el, withOwn, settings, lexicon, { version: '1.0.0', update: { kind: 'idle' } });
    return el;
  };
  const shown = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.settings-part:not([hidden])')].map((p) => p.dataset['part']);
  const chosen = (el: HTMLElement) => [...el.querySelectorAll('.settings-tab[aria-selected=true]')].map((t) => t.textContent);

  it('starts with the stores and shows one part at a time', () => {
    const el = draw();
    expect([shown(el), chosen(el)]).toEqual([['stores'], ['Hurtownie i wysyłka']]);
    showTab(el, 'results');
    expect([shown(el), chosen(el)]).toEqual([['results'], ['Ceny i wyniki']]);
  });
  it('stays on its part when drawn again, and falls back to the stores when the part is gone', () => {
    const el = draw();
    showTab(el, 'program');
    expect(shown(draw(el))).toEqual(['program']);
    renderSettings(el, withOwn, settings);
    expect(shown(el)).toEqual(['stores']);
  });
  it('saves the hidden parts too', () => {
    const el = draw();
    el.querySelector<HTMLInputElement>('input[name=timeout]')!.value = '30';
    showTab(el, 'lexicon');
    expect(readSettings(el, settings)).toEqual({ ...settings, timeoutMs: 30000 });
  });
  it('moves between the parts with the arrows, round the ends', () => {
    const tabs = [...draw().querySelectorAll<HTMLElement>('.settings-tab')];
    expect(tabAfterKey(tabs[0]!, 'ArrowRight')).toBe('results');
    expect(tabAfterKey(tabs[0]!, 'ArrowLeft')).toBe('program');
    expect(tabAfterKey(tabs[3]!, 'ArrowRight')).toBe('stores');
    expect(tabAfterKey(tabs[2]!, 'Home')).toBe('stores');
    expect(tabAfterKey(tabs[0]!, 'a')).toBeNull();
  });
  it('keeps the actions of a store behind "Więcej", and open ones open when drawn again', () => {
    const el = draw();
    const actions = () => [...el.querySelectorAll<HTMLElement>('.store-actions')].map((a) => a.hidden);
    const more = () => el.querySelectorAll<HTMLButtonElement>('.store-more')[2]!;
    expect(actions()).toEqual([true, true, true]);
    toggleActions(more());
    expect(actions()).toEqual([true, true, false]);
    expect([more().textContent, more().getAttribute('aria-expanded'), more().getAttribute('aria-label')]).toEqual(['Mniej', 'true', 'Mniej: <b>Nowa</b>']);
    draw(el);
    expect(actions()).toEqual([true, true, false]);
    toggleActions(more());
    expect(actions()).toEqual([true, true, true]);
  });
});

describe('switches of the filtering', () => {
  it('reads them back, and keeps the saved ones the panel does not show', () => {
    const el = document.createElement('section');
    const s: Settings = { ...settings, rawResults: true, useSynonyms: false, useVariants: false };
    renderSettings(el, stores, s);
    expect(readSettings(el, s)).toEqual(s);
    renderSettings(el, stores, s, { synonyms: [], variants: [] });
    expect(readSettings(el, s)).toEqual(s);
    el.querySelector<HTMLInputElement>('input[name=useSynonyms]')!.checked = true;
    el.querySelector<HTMLInputElement>('input[name=rawResults]')!.checked = false;
    expect(readSettings(el, s)).toMatchObject({ useSynonyms: true, useVariants: false, rawResults: false });
  });
});

describe('the program itself in the settings', () => {
  const withApp = (over: Partial<Settings> = {}, diagnostics?: number): HTMLElement => {
    const el = document.createElement('section');
    renderSettings(el, stores, { ...settings, ...over }, undefined, { version: '1.0.0', update: { kind: 'current' }, ...(diagnostics === undefined ? {} : { diagnostics }) });
    return el;
  };
  const group = (el: HTMLElement) => [...el.querySelectorAll('fieldset')].find((f) => f.querySelector('legend')?.textContent === 'Program');
  const count = (el: HTMLElement) => el.querySelector<HTMLInputElement>('input[name=countUse]')!;

  it('shows the version, a button to look for a newer one and what came of it', () => {
    const set = group(withApp())!;
    expect(set.textContent).toContain('Wersja 1.0.0');
    expect(set.querySelector('button.check-updates')?.textContent).toBe('Sprawdź aktualizacje');
    expect(set.querySelector('[role=status]')?.textContent).toBe('Masz najnowszą wersję.');
  });
  it('has a button to report a mistake', () => {
    expect(group(withApp())!.querySelector('button.report-bug')?.textContent).toBe('Zgłoś błąd');
  });
  it('shows how many diagnostic files there are, next to the button that removes them', () => {
    const el = withApp({}, 3);
    const line = el.querySelector('.diagnostics-line')!;
    expect(line.textContent).toBe('Zapisy diagnostyczne: 3');
    expect(line.parentElement?.querySelector('button.clear-diagnostics')?.textContent).toBe('Usuń zapisy');
    renderDiagnosticsLine(el, 0);
    expect(el.querySelector('.diagnostics-line')).toBe(line);
    expect(line.textContent).toBe('Zapisy diagnostyczne: 0');
    expect(() => renderDiagnosticsLine(panel(), 1)).not.toThrow();
    // Not counted yet: no number that could be wrong.
    expect(withApp().querySelector('.diagnostics-line')?.textContent).toBe('Zapisy diagnostyczne: …');
  });
  it('is left out when nothing is known about the program', () => {
    expect(group(panel())).toBeUndefined();
  });
  it('replaces only the text of the status line', () => {
    const el = withApp();
    const line = el.querySelector('[role=status]')!;
    renderUpdateLine(el, { kind: 'downloading', version: '<i>2</i>' });
    expect(el.querySelector('[role=status]')).toBe(line);
    expect(line.textContent).toBe('Pobieram wersję <i>2</i>…');
    expect(() => renderUpdateLine(panel(), { kind: 'idle' })).not.toThrow();
  });
  it('reads the switch of the counter back, and leaves it alone when it is not shown', () => {
    const el = withApp();
    expect(count(el).checked).toBe(true);
    expect(count(el).closest('label')?.textContent).toContain('Wysyłaj anonimową informację, że program jest używany');
    count(el).checked = false;
    expect(readSettings(el, settings).countUse).toBe(false);
    expect(count(withApp({ countUse: false })).checked).toBe(false);
    expect(readSettings(panel(), { ...settings, countUse: false, countNoticeSeen: true })).toMatchObject({ countUse: false, countNoticeSeen: true });
  });
});
