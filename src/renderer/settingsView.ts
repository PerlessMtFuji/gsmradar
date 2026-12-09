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

function button(className: string, text: string, storeId?: string): HTMLButtonElement {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.textContent = text;
  if (storeId !== undefined) node.dataset['storeId'] = storeId;
  return node;
}

/** One store's entry: its checkbox, and for a store the user added the marker plus re-teach and remove. */
function storeEntry(store: StoreInfo, checked: boolean): HTMLElement {
  const label = labelled(input('checkbox', { name: 'store', value: store.id, checked }), store.name);
  if (!store.userAdded) return label;
  const marker = document.createElement('span');
  marker.className = 'own-store';
  marker.textContent = 'własna';
  label.append(' ', marker);
  // The buttons stay outside the label, so clicking them never toggles the checkbox.
  const entry = document.createElement('span');
  entry.className = 'store-entry';
  entry.append(label, button('reteach-store', 'Naucz od nowa', store.id), button('remove-store', 'Usuń', store.id));
  return entry;
}

export function renderSettings(container: HTMLElement, stores: StoreInfo[], settings: Settings): void {
  const storeSet = fieldset('Przeszukiwane hurtownie');
  for (const store of stores) storeSet.append(storeEntry(store, !settings.disabledStores.includes(store.id)));
  storeSet.append(button('add-store', 'Dodaj hurtownię'));

  const vatSet = fieldset('Porównuj ceny');
  for (const mode of ['netto', 'brutto'] as const) {
    vatSet.append(labelled(input('radio', { name: 'compareVat', value: mode, checked: settings.compareVat === mode }), mode));
  }

  const otherSet = fieldset('Pozostałe');
  const timeout = input('number', { name: 'timeout', min: '5', max: '60', value: String(Math.round(settings.timeoutMs / 1000)) });
  const lexicon = button('edit-lexicon', 'Edytuj synonimy');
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
