// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readSettings, renderSettings } from '../../src/renderer/settingsView';
import { DEFAULT_SETTINGS, type Settings } from '../../src/shared/types';

const stores = [
  { id: 'gsmok', name: 'GSMOK' },
  { id: 'marcell', name: 'Mar-Cell' },
];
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
