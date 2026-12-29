// The store wizard's panel: one question at a time for the current TeachState. Pure DOM, no IPC.
// Buttons carry their event as JSON in `data-event`; a button with `data-input` sends the text of the field
// with that name. Everything read from the store page goes in through textContent or an input's value.
import { awayMessage, MSG_CHALLENGE, MSG_DIAGNOSTICS_WARNING, MSG_FAILED, type FixTarget, type TeachEvent, type TeachState } from '../core/teachFlow';
import type { Currency, VatMode } from '../shared/types';

const TOTAL_STEPS = 7;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/** "1 produkt", "3 produkty", "5 produktów". */
export function products(n: number): string {
  if (n === 1) return '1 produkt';
  const few = n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14);
  return `${n} ${few ? 'produkty' : 'produktów'}`;
}

interface Answer {
  label: string;
  event: TeachEvent | { type: 'address' | 'phrase1' | 'phrase2' };
  /** The field whose text goes with the event. */
  input?: string;
  primary?: boolean;
  /** Stays usable while the wizard is busy. */
  whileBusy?: boolean;
}

interface Body {
  question?: string;
  /** Lines under the question (the reading, notes…), each a text node. */
  details: HTMLElement[];
  answers: Answer[];
  /** A text field shown above the answers. */
  field?: { name: string; value?: string; label?: string; placeholder?: string };
  /** Whether the editable store name is shown. */
  nameField?: boolean;
  /** The step itself says what is going on; no generic busy line. */
  quietBusy?: boolean;
}

const PICK_QUESTION: Record<FixTarget, string> = {
  title: 'Kliknij po lewej nazwę pierwszego produktu.',
  price: 'Kliknij po lewej cenę pierwszego produktu.',
  availability:
    'Kliknij po lewej dostępność pierwszego produktu. Jeśli sklep oznacza tylko niedostępne, kliknij taką plakietkę na dowolnym produkcie.',
  cards: 'Kliknij po lewej nazwę pierwszego produktu, potem drugiego.',
  'wrong-results': 'Kliknij po lewej nazwę pierwszego produktu.',
};

const VAT_TEXT: Record<VatMode, string> = {
  brutto: 'brutto',
  netto: 'netto',
  nieznane: 'nie wiem — będą pokazywane osobno',
};

const CURRENCIES: Array<[Currency, string]> = [
  ['PLN', 'zł (PLN)'],
  ['EUR', '€ (EUR)'],
  ['USD', '$ (USD)'],
  ['GBP', '£ (GBP)'],
];

function readingLines(s: TeachState): HTMLElement[] {
  const r = s.reading;
  if (!r) return [];
  const line = (label: string, value: string): HTMLElement => {
    const p = node('p', 'reading-line');
    p.append(node('span', 'reading-label', `${label}: `), node('span', 'reading-value', value));
    return p;
  };
  const list = node('div', 'reading');
  list.append(line('Nazwa', r.title), line('Cena', r.priceText));
  if (r.hasAvailability) list.append(line('Dostępny', r.stock === null ? 'nie wiem' : r.stock ? 'tak' : 'nie'));
  if (r.markedOut !== undefined) list.append(line('Niedostępne oznaczone plakietką', `${r.markedOut} z ${r.count}`));
  return [node('p', '', `Znalazłem ${products(r.count)}. Pierwszy zaznaczyłem po lewej:`), list];
}

function body(s: TeachState): Body {
  switch (s.step) {
    case 'address':
      return {
        question: 'Wklej adres hurtowni.',
        details: [],
        field: { name: 'address', placeholder: 'np. sklep-gsm.pl' },
        answers: [{ label: 'Dalej', event: { type: 'address' }, input: 'address', primary: true }],
      };
    case 'login':
      return {
        question: s.host ? `Zaloguj się po lewej na stronie ${s.host}.` : 'Zaloguj się po lewej tak jak zwykle.',
        details: [],
        nameField: true,
        answers: [
          { label: 'Jestem zalogowany', event: { type: 'logged-in' }, primary: true },
          { label: 'Ta hurtownia nie wymaga logowania', event: { type: 'no-login' } },
        ],
      };
    case 'search':
      return {
        question:
          'Wpisz część, której ta hurtownia ma dużo, np. baterię. Jeśli pole wyszukiwania po lewej jest schowane, najpierw je otwórz.',
        details: [],
        field: { name: 'phrase1', value: s.firstPhrase, placeholder: 'np. bateria' },
        answers: [{ label: 'Dalej', event: { type: 'phrase1' }, input: 'phrase1', primary: true }],
      };
    case 'point-search':
      return {
        question: s.searchPart === 'button' ? 'Kliknij po lewej przycisk, który uruchamia szukanie.' : 'Kliknij po lewej pole wyszukiwania.',
        details: [],
        answers: [],
        quietBusy: true,
      };
    case 'search-sent':
      return {
        question: `Czy po lewej widać wyniki dla „${s.firstPhrase ?? ''}”?`,
        details: [],
        answers: [
          { label: 'Widzę wyniki', event: { type: 'results-visible' }, primary: true },
          { label: 'Nic się nie stało', event: { type: 'nothing-happened' } },
        ],
      };
    case 'confirm': {
      if (!s.reading) return { details: [], answers: [] };
      const answers: Answer[] = [
        { label: 'Tak', event: { type: 'yes' }, primary: true },
        { label: 'Nie', event: { type: 'no' } },
      ];
      if (s.pickTarget === 'availability') answers.push({ label: 'Nie widać jej na liście', event: { type: 'no-availability' } });
      return {
        details: [...readingLines(s), node('p', 'question', 'Czy to się zgadza z tym, co widzisz po lewej?')],
        answers,
      };
    }
    case 'whats-wrong': {
      const answers: Answer[] = [
        { label: 'Nazwa', event: { type: 'fix', target: 'title' } },
        { label: 'Cena', event: { type: 'fix', target: 'price' } },
        { label: 'Dostępność', event: { type: 'fix', target: 'availability' } },
        { label: 'To nie jest pierwszy produkt', event: { type: 'fix', target: 'cards' } },
      ];
      if (s.run === 2) answers.push({ label: 'To nie są wyniki dla tej części', event: { type: 'fix', target: 'wrong-results' } });
      return { question: 'Co się nie zgadza?', details: [], answers };
    }
    case 'pick': {
      const target = s.pickTarget ?? 'cards';
      const answers: Answer[] =
        target === 'availability'
          ? [{ label: 'Nie widać jej na liście', event: { type: 'no-availability' }, whileBusy: true }]
          : [];
      return {
        question: PICK_QUESTION[target],
        details: [node('p', 'hint', 'Kliknięcie nie uruchamia niczego na stronie hurtowni.')],
        answers,
        quietBusy: true,
      };
    }
    case 'vat': {
      const ask = s.ask;
      if (ask?.labelled) {
        const p = node('p', 'question');
        p.append('Hurtownia podpisuje cenę jako ', node('strong', '', ask.labelled), ': ', node('span', 'amount', ask.amountText), '.');
        return {
          details: [p],
          answers: [
            { label: 'Zgadza się', event: { type: 'vat', mode: ask.labelled }, primary: true },
            { label: 'Nie wiem', event: { type: 'vat', mode: 'nieznane' } },
          ],
        };
      }
      return {
        question: `Na stronie jest ${ask?.amountText ?? 'cena'}. Czy na fakturze płacisz tyle, czy więcej o VAT?`,
        details: [],
        answers: [
          { label: 'Tyle samo', event: { type: 'vat', mode: 'brutto' } },
          { label: 'Więcej o VAT', event: { type: 'vat', mode: 'netto' } },
          { label: 'Nie wiem', event: { type: 'vat', mode: 'nieznane' } },
        ],
      };
    }
    case 'currency':
      return {
        question: 'Przy cenie nie ma znaku waluty. W jakiej walucie są ceny?',
        details: [],
        answers: CURRENCIES.map(([currency, label]) => ({ label, event: { type: 'currency', currency } })),
      };
    case 'phrase2':
      return {
        question: 'Wpisz tutaj inną część, którą ta hurtownia ma.',
        details: [],
        field: { name: 'phrase2', placeholder: 'np. taśma ładowania' },
        answers: [{ label: 'Sprawdź', event: { type: 'phrase2' }, input: 'phrase2', primary: true }],
      };
    case 'checking':
      return { details: [], answers: [] };
    case 'summary': {
      const details: HTMLElement[] = [];
      const sum = s.summary;
      if (sum) {
        details.push(node('p', '', `W pierwszej próbie odczytałem ${products(sum.run1)}, w drugiej ${sum.run2}.`));
        details.push(node('p', '', `Ceny: ${VAT_TEXT[sum.vatMode]}`));
      } else if (s.reading) {
        details.push(node('p', '', `W ostatniej próbie odczytałem ${products(s.reading.count)}.`));
      }
      if (s.notes.length > 0) {
        const list = node('ul', 'notes');
        for (const note of s.notes) list.append(node('li', '', note));
        details.push(list);
      }
      return {
        question: 'Wszystko sprawdzone.',
        details,
        nameField: true,
        answers: [{ label: 'Dodaj hurtownię', event: { type: 'save' }, primary: true }],
      };
    }
    case 'failed':
      return {
        question: MSG_FAILED,
        details: [node('p', 'warning', MSG_DIAGNOSTICS_WARNING)],
        answers: [{ label: 'Zapisz stronę do diagnostyki', event: { type: 'save-diagnostics' }, whileBusy: true }],
      };
    case 'done':
      return { question: 'Gotowe.', details: [], answers: [] };
  }
}

function button(a: Answer, disabled: boolean): HTMLButtonElement {
  const b = node('button', a.primary ? 'primary' : '', a.label);
  b.type = 'button';
  b.dataset['event'] = JSON.stringify(a.event);
  if (a.input) b.dataset['input'] = a.input;
  b.disabled = disabled;
  return b;
}

function textField(name: string, value: string, label?: string, placeholder?: string): HTMLElement {
  const input = node('input', '');
  input.type = 'text';
  input.name = name;
  input.value = value;
  input.autocomplete = 'off';
  input.spellcheck = false;
  if (placeholder) input.placeholder = placeholder;
  if (!label) return input;
  const wrap = node('label', 'field');
  wrap.append(node('span', 'field-label', label), input);
  return wrap;
}

export function renderTeach(container: HTMLElement, s: TeachState): void {
  const b = body(s);
  const blocked = s.busy || s.challenge;
  const parts: HTMLElement[] = [node('p', 'step-no', `Krok ${s.stepNo} z ${TOTAL_STEPS}`)];

  if (s.challenge) parts.push(node('p', 'notice', MSG_CHALLENGE));
  if (s.away !== undefined) parts.push(node('p', 'notice', awayMessage(s.away, s.reteach)));
  if (b.question) parts.push(node('h1', 'question', b.question));
  parts.push(...b.details);
  if (b.nameField && !blocked) parts.push(textField('name', s.name ?? '', 'Nazwa hurtowni'));
  if (b.field) parts.push(textField(b.field.name, b.field.value ?? '', b.field.label, b.field.placeholder));
  // The failure page already says it in the question.
  if (s.message && s.message !== b.question) parts.push(node('p', 'message', s.message));
  if (s.busy && !s.challenge && !b.quietBusy && s.step !== 'done') parts.push(node('p', 'busy', 'Sprawdzam…'));

  if (b.answers.length > 0) {
    const answers = node('div', 'answers');
    for (const a of b.answers) answers.append(button(a, a.whileBusy ? s.challenge : blocked));
    parts.push(answers);
  }
  if (s.step !== 'done') {
    const cancel = button({ label: 'Przerwij dodawanie', event: { type: 'cancel' } }, false);
    cancel.className = 'cancel';
    parts.push(cancel);
  }
  container.replaceChildren(...parts);
}
