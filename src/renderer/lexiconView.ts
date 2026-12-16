import type { Lexicon, Settings } from '../shared/types';

/**
 * The synonym editor in the settings panel: each group a row of phrases with a field to add one more, and the
 * model variants the same way. The panel holds no state of its own — app.ts applies each edit and draws it anew.
 */

/** One edit asked for in the editor, read from the clicked button or the field where Enter was pressed. */
export type LexiconEdit =
  | { type: 'add-synonym'; group: number; text: string }
  | { type: 'remove-synonym'; group: number; index: number }
  | { type: 'add-group'; text: string }
  | { type: 'remove-group'; group: number }
  | { type: 'add-variant'; text: string }
  | { type: 'remove-variant'; index: number }
  | { type: 'reset' };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className: string, text: string, label?: string): HTMLButtonElement {
  const node = el('button', className, text);
  node.type = 'button';
  if (label !== undefined) node.setAttribute('aria-label', label);
  return node;
}

/** A phrase as a tag with a button that takes it away. */
function chip(text: string, removeLabel: string, data: Record<string, number>): HTMLElement {
  const node = el('span', 'lex-chip');
  node.append(el('span', 'lex-word', text));
  const remove = button('lex-remove', '×', removeLabel);
  Object.assign(remove.dataset, Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)])));
  node.append(remove);
  return node;
}

/** A field that adds what is typed on Enter or with its button. */
function adder(kind: string, placeholder: string, label: string, group?: number): HTMLElement {
  const wrap = el('span', 'lex-adder');
  const field = document.createElement('input');
  field.type = 'text';
  field.className = 'lex-input';
  field.dataset['add'] = kind;
  if (group !== undefined) field.dataset['group'] = String(group);
  field.placeholder = placeholder;
  field.setAttribute('aria-label', label);
  field.autocomplete = 'off';
  field.spellcheck = false;
  const add = button('lex-add', 'Dodaj', label);
  wrap.append(field, add);
  return wrap;
}

/** One sheet: its heading, the switch for the whole feature and a note saying what it does (or what is off). */
function fieldset(legend: string, name: 'useSynonyms' | 'useVariants', label: string, on: boolean, note: string): HTMLFieldSetElement {
  const set = el('fieldset', 'lexicon');
  const box = el('input', 'lex-switch');
  box.type = 'checkbox';
  box.name = name;
  box.checked = on;
  const line = el('label', '');
  line.append(box, ` ${label}`);
  set.append(el('legend', '', legend), line, el('p', 'lex-note', note));
  return set;
}

/** Both sheets; one that is switched off keeps its words saved but does not show them. */
export function renderLexicon(
  lexicon: Lexicon,
  { useSynonyms, useVariants }: Pick<Settings, 'useSynonyms' | 'useVariants'> = { useSynonyms: true, useVariants: true },
): HTMLFieldSetElement[] {
  const synonyms = fieldset(
    'Synonimy',
    'useSynonyms',
    'Używaj synonimów',
    useSynonyms,
    !useSynonyms
      ? 'Wyłączone: liczą się tylko słowa dokładnie takie, jak wpisane, a hurtownie dostają frazę bez tłumaczenia.'
      : 'Słowa w jednej grupie znaczą to samo: szukając „lcd”, zobaczysz też oferty z „wyświetlaczem” czy „ekranem”. Wielkość liter i polskie znaki nie mają znaczenia.',
  );
  if (useSynonyms) lexicon.synonyms.forEach((words, group) => {
    const row = el('div', 'lex-group');
    row.dataset['group'] = String(group);
    const chips = el('div', 'lex-chips');
    words.forEach((word, index) => chips.append(chip(word, `Usuń „${word}” z grupy`, { group, index })));
    chips.append(adder('synonym', 'dodaj słowo…', `Dodaj słowo do grupy „${words[0] ?? ''}”`, group));
    const drop = button('lex-remove-group', 'Usuń grupę');
    drop.dataset['group'] = String(group);
    row.append(chips, drop);
    synonyms.append(row);
  });
  const fresh = el('div', 'lex-group lex-new');
  fresh.append(adder('group', 'nowa grupa — wpisz pierwsze słowo…', 'Dodaj nową grupę synonimów'));
  if (useSynonyms) synonyms.append(fresh);

  const variants = fieldset(
    'Warianty modelu',
    'useVariants',
    'Rozróżniaj warianty modelu',
    useVariants,
    !useVariants
      ? 'Wyłączone: „iphone 13” pokaże też „13 Pro”, „13 mini” i pozostałe odmiany.'
      : 'Słowa, które odróżniają modele: „iphone 13” nie pokaże „13 Pro Max”, dopóki „pro” i „max” są na tej liście.',
  );
  const row = el('div', 'lex-group');
  const chips = el('div', 'lex-chips');
  lexicon.variants.forEach((word, index) => chips.append(chip(word, `Usuń wariant „${word}”`, { variant: index })));
  chips.append(adder('variant', 'dodaj wariant…', 'Dodaj wariant modelu'));
  row.append(chips);
  if (useVariants) variants.append(row);
  const reset = el('div', 'lex-group lex-reset');
  reset.append(button('lex-reset-button', 'Przywróć domyślne synonimy i warianty'));
  variants.append(reset);

  return [synonyms, variants];
}

const num = (v: string | undefined): number => Number(v ?? NaN);

/** The edit a click in the editor asks for; null for a click on anything else. */
export function lexiconClick(target: HTMLElement): LexiconEdit | null {
  if (target.closest('.lex-reset-button')) return { type: 'reset' };
  const remove = target.closest<HTMLElement>('.lex-remove');
  if (remove) {
    const { group, index, variant } = remove.dataset;
    if (variant !== undefined) return { type: 'remove-variant', index: num(variant) };
    return { type: 'remove-synonym', group: num(group), index: num(index) };
  }
  const dropGroup = target.closest<HTMLElement>('.lex-remove-group');
  if (dropGroup) return { type: 'remove-group', group: num(dropGroup.dataset['group']) };
  const add = target.closest<HTMLElement>('.lex-add');
  const field = add?.parentElement?.querySelector<HTMLInputElement>('.lex-input');
  return field ? lexiconAdd(field) : null;
}

/** The edit that adds what the field holds; null for an empty field or one that is not the editor's. */
export function lexiconAdd(field: HTMLInputElement): LexiconEdit | null {
  const text = field.value;
  if (text.trim() === '') return null;
  const kind = field.dataset['add'];
  if (kind === 'synonym') return { type: 'add-synonym', group: num(field.dataset['group']), text };
  if (kind === 'group') return { type: 'add-group', text };
  if (kind === 'variant') return { type: 'add-variant', text };
  return null;
}
