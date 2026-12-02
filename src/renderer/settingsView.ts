import type { StoreInfo } from '../shared/api';
import { sanitizeSettings } from '../shared/settings';
import type { Settings } from '../shared/types';

function fieldset(legend: string): HTMLFieldSetElement {
  const set = document.createElement('fieldset');
  const title = document.createElement('legend');
  title.textContent = legend;
  set.append(title);
  return set;
}

function labelled(input: HTMLInputElement, text: string, before = false): HTMLLabelElement {
  const label = document.createElement('label');
  if (before) label.append(`${text} `, input);
  else label.append(input, ` ${text}`);
  return label;
}

function input(type: string, attrs: Partial<HTMLInputElement>): HTMLInputElement {
  const node = document.createElement('input');
  node.type = type;
  Object.assign(node, attrs);
  return node;
}

export function renderSettings(container: HTMLElement, stores: StoreInfo[], settings: Settings): void {
  const storeSet = fieldset('Przeszukiwane hurtownie');
  for (const store of stores) {
    const checked = !settings.disabledStores.includes(store.id);
    storeSet.append(labelled(input('checkbox', { name: 'store', value: store.id, checked }), store.name));
  }

  const vatSet = fieldset('Porównuj ceny');
  for (const mode of ['netto', 'brutto'] as const) {
    vatSet.append(labelled(input('radio', { name: 'compareVat', value: mode, checked: settings.compareVat === mode }), mode));
  }

  const otherSet = fieldset('Pozostałe');
  const timeout = input('number', { name: 'timeout', min: '5', max: '60', value: String(Math.round(settings.timeoutMs / 1000)) });
  const lexicon = document.createElement('button');
  lexicon.type = 'button';
  lexicon.className = 'edit-lexicon';
  lexicon.textContent = 'Edytuj synonimy';
  otherSet.append(labelled(timeout, 'Limit czasu na hurtownię (s):', true), lexicon);

  container.replaceChildren(storeSet, vatSet, otherSet);
}

/** Reads the panel back into valid settings (fields the panel does not show come from `base`); out-of-range or empty values fall to the nearest valid one. */
export function readSettings(container: HTMLElement, base: Settings): Settings {
  const stores = [...container.querySelectorAll<HTMLInputElement>('input[name=store]')];
  const seconds = Number.parseFloat(container.querySelector<HTMLInputElement>('input[name=timeout]')?.value ?? '');
  return sanitizeSettings({
    ...base,
    disabledStores: stores.filter((s) => !s.checked).map((s) => s.value),
    timeoutMs: Number.isFinite(seconds) ? seconds * 1000 : undefined,
    compareVat: container.querySelector<HTMLInputElement>('input[name=compareVat]:checked')?.value,
  });
}
