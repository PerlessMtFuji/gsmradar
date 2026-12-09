// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readSettings, renderSettings } from '../../src/renderer/settingsView';
import { DEFAULT_SETTINGS, type Settings } from '../../src/shared/types';

const stores = [
  { id: 'gsmok', name: 'GSMOK', userAdded: false },
  { id: 'marcell', name: 'Mar-Cell', userAdded: false },
];
const withOwn = [...stores, { id: 'u-nowa-pl', name: '<b>Nowa</b>', userAdded: true }];
const settings: Settings = { ...DEFAULT_SETTINGS, disabledStores: ['marcell'], timeoutMs: 20000, compareVat: 'brutto' };

function panel(): HTMLElement {
  const el = document.createElement('section');
  renderSettings(el, stores, settings);
  return el;
}
const box = (el: HTMLElement, id: string) => el.querySelector<HTMLInputElement>(`input[type=checkbox][value="${id}"]`);

describe('renderSettings', () => {
  it('shows a checkbox per store, ticked when the store is enabled', () => {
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
  it('offers to edit synonyms', () => {
    expect(panel().querySelector('button.edit-lexicon')?.textContent).toBe('Edytuj synonimy');
  });
});

describe('renderSettings with a store added by the user', () => {
  function ownPanel(): HTMLElement {
    const el = document.createElement('section');
    renderSettings(el, withOwn, { ...settings, disabledStores: ['marcell', 'u-nowa-pl'] });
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
    for (const b of el.querySelectorAll('button.reteach-store, button.remove-store')) expect(b.closest('label')).toBeNull();
  });

  it('gives built-in stores only the checkbox', () => {
    const el = ownPanel();
    for (const id of ['gsmok', 'marcell']) {
      expect(el.querySelector(`[data-store-id="${id}"]`)).toBeNull();
      expect(box(el, id)?.closest('label')?.querySelector('.own-store')).toBeNull();
    }
  });

  it('ends the store section with a button to add a store', () => {
    const last = storeSet(ownPanel()).lastElementChild;
    expect(last?.matches('button.add-store')).toBe(true);
    expect(last?.textContent).toBe('Dodaj hurtownię');
    expect(storeSet(panel()).lastElementChild?.matches('button.add-store')).toBe(true);
  });

  it('reads the settings back as before', () => {
    const el = ownPanel();
    expect(readSettings(el, settings).disabledStores).toEqual(['marcell', 'u-nowa-pl']);
    box(el, 'u-nowa-pl')!.checked = true;
    expect(readSettings(el, settings).disabledStores).toEqual(['marcell']);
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
    expect(readSettings(el, settings)).toEqual({ ...settings, disabledStores: ['gsmok'], timeoutMs: 30000, compareVat: 'netto' });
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
    const read = readSettings(el, { ...DEFAULT_SETTINGS, sort: 'title', availableFirst: false });
    expect(read.compareVat).toBe('netto');
    expect(read.sort).toBe('title');
    expect(read.availableFirst).toBe(false);
  });
});
