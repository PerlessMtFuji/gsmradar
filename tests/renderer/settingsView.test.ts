// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { readSettings, renderSettings } from '../../src/renderer/settingsView';
import type { Settings } from '../../src/shared/types';

const stores = [
  { id: 'gsmok', name: 'GSMOK' },
  { id: 'marcell', name: 'Mar-Cell' },
];
const settings: Settings = { disabledStores: ['marcell'], timeoutMs: 20000, compareVat: 'brutto' };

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
    expect(readSettings(panel())).toEqual(settings);
  });
  it('reflects the changes made in the panel', () => {
    const el = panel();
    box(el, 'gsmok')!.checked = false;
    box(el, 'marcell')!.checked = true;
    el.querySelector<HTMLInputElement>('input[name=timeout]')!.value = '30';
    el.querySelector<HTMLInputElement>('input[name=compareVat][value=netto]')!.checked = true;
    expect(readSettings(el)).toEqual({ disabledStores: ['gsmok'], timeoutMs: 30000, compareVat: 'netto' });
  });
  it('keeps a typed timeout within 5–60 s and survives rubbish', () => {
    const el = panel();
    const timeout = el.querySelector<HTMLInputElement>('input[name=timeout]')!;
    timeout.value = '2';
    expect(readSettings(el).timeoutMs).toBe(5000);
    timeout.value = '600';
    expect(readSettings(el).timeoutMs).toBe(60000);
    timeout.value = '';
    expect(readSettings(el).timeoutMs).toBe(15000);
  });
});
