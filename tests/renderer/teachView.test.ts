// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  awayMessage,
  MSG_CHALLENGE,
  MSG_DIAGNOSTICS_WARNING,
  MSG_FAILED,
  MSG_PICK_AGAIN,
  MSG_POINT_AGAIN,
  type Reading,
  type TeachEvent,
  type TeachState,
  type TeachStep,
} from '../../src/core/teachFlow';
import { renderTeach } from '../../src/renderer/teachView';

const reading: Reading = { count: 24, title: 'Wyświetlacz iPhone 13 OLED', priceText: '189,00 zł', stock: true, hasAvailability: true };

function state(step: TeachStep, over: Partial<TeachState> = {}): TeachState {
  return { step, stepNo: 1, reteach: false, run: 1, rounds: 0, notes: [], busy: false, challenge: false, ...over };
}

function panel(s: TeachState): HTMLElement {
  const el = document.createElement('div');
  renderTeach(el, s);
  return el;
}

const text = (el: HTMLElement): string => (el.textContent ?? '').replace(/\s+/g, ' ');
const buttons = (el: HTMLElement): HTMLButtonElement[] => [...el.querySelectorAll<HTMLButtonElement>('button')];
const events = (el: HTMLElement): TeachEvent[] =>
  buttons(el)
    .filter((b) => b.dataset['event'])
    .map((b) => JSON.parse(b.dataset['event']!) as TeachEvent);
const button = (el: HTMLElement, label: string): HTMLButtonElement | undefined =>
  buttons(el).find((b) => b.textContent === label);
const eventOf = (el: HTMLElement, label: string): TeachEvent | undefined => {
  const b = button(el, label);
  return b?.dataset['event'] ? (JSON.parse(b.dataset['event']) as TeachEvent) : undefined;
};

describe('renderTeach: steps', () => {
  it('step 1 asks for the address with a field and a button that sends it', () => {
    const el = panel(state('address'));
    expect(text(el)).toContain('Krok 1 z 7');
    expect(text(el)).toContain('Wklej adres hurtowni.');
    const field = el.querySelector<HTMLInputElement>('input[name="address"]');
    expect(field).not.toBeNull();
    const next = button(el, 'Dalej');
    expect(next && JSON.parse(next.dataset['event']!)).toEqual({ type: 'address' });
    expect(next?.dataset['input']).toBe('address');
  });

  it('shows the message under the question', () => {
    const el = panel(state('address', { message: 'To nie wygląda na adres hurtowni.' }));
    expect(text(el)).toContain('To nie wygląda na adres hurtowni.');
  });

  it('step 2 asks to log in, with the editable store name', () => {
    const el = panel(state('login', { stepNo: 2, name: 'Sklep GSM' }));
    expect(text(el)).toContain('Krok 2 z 7');
    expect(text(el)).toContain('Zaloguj się po lewej tak jak zwykle.');
    expect(eventOf(el, 'Jestem zalogowany')).toEqual({ type: 'logged-in' });
    expect(eventOf(el, 'Ta hurtownia nie wymaga logowania')).toEqual({ type: 'no-login' });
    expect(el.querySelector<HTMLInputElement>('input[name="name"]')?.value).toBe('Sklep GSM');
  });

  it('step 2 says on whose page to log in, as plain text', () => {
    const el = panel(state('login', { stepNo: 2, host: 'sklep.com.pl' }));
    expect(el.querySelector('h1')?.textContent).toBe('Zaloguj się po lewej na stronie sklep.com.pl.');
    const odd = panel(state('login', { stepNo: 2, host: '<img src=x>' }));
    expect(odd.querySelector('img')).toBeNull();
    expect(odd.querySelector('h1')?.textContent).toBe('Zaloguj się po lewej na stronie <img src=x>.');
  });

  it('step 3 asks for a part with a field', () => {
    const el = panel(state('search', { stepNo: 3 }));
    expect(text(el)).toContain('Krok 3 z 7');
    expect(el.querySelector('h1')?.textContent).toBe(
      'Wpisz część, której ta hurtownia ma dużo, np. baterię. Jeśli pole wyszukiwania po lewej jest schowane, najpierw je otwórz.',
    );
    expect(el.querySelector<HTMLInputElement>('input[name="phrase1"]')?.value).toBe('');
    expect(eventOf(el, 'Dalej')).toEqual({ type: 'phrase1' });
    expect(button(el, 'Dalej')?.dataset['input']).toBe('phrase1');
  });

  it('step 3 keeps the part when the wizard comes back to it', () => {
    const el = panel(state('search', { stepNo: 3, firstPhrase: '"><img src=x>', message: 'Powód' }));
    expect(el.querySelector<HTMLInputElement>('input[name="phrase1"]')?.value).toBe('"><img src=x>');
    expect(el.querySelector('img')).toBeNull();
    expect(text(el)).toContain('Powód');
  });

  it('step 3 asks to point at the search field, then at its button if need be', () => {
    const field = panel(state('point-search', { stepNo: 3, searchPart: 'field', busy: true }));
    expect(field.querySelector('h1')?.textContent).toBe('Kliknij po lewej pole wyszukiwania.');
    const send = panel(state('point-search', { stepNo: 3, searchPart: 'button', busy: true, message: MSG_POINT_AGAIN }));
    expect(send.querySelector('h1')?.textContent).toBe('Kliknij po lewej przycisk, który uruchamia szukanie.');
    expect(text(send)).toContain(MSG_POINT_AGAIN);
    for (const el of [field, send]) {
      expect(buttons(el).map((b) => b.textContent)).toEqual(['Przerwij dodawanie']);
      expect(text(el)).not.toContain('Sprawdzam…');
    }
  });

  it('says whose page is on the left while a click is waited for, as plain text', () => {
    for (const step of [state('point-search', { searchPart: 'field' }), state('point-search', { searchPart: 'button' }), state('pick', { pickTarget: 'price' })]) {
      for (const reteach of [false, true]) {
        const s = { ...step, busy: true, reteach };
        const el = panel({ ...s, away: 'nowy.test' });
        expect(el.querySelector('.notice')?.textContent).toBe(awayMessage('nowy.test', reteach));
        expect(panel({ ...s, away: '<img src=x>' }).querySelector('img')).toBeNull();
        expect(panel(s).querySelector('.notice')).toBeNull();
      }
    }
  });

  it('step 3 asks whether the results are there, with the part as plain text', () => {
    const el = panel(state('search-sent', { stepNo: 3, firstPhrase: 'bateria <img src=x>' }));
    expect(el.querySelector('h1')?.textContent).toBe('Czy po lewej widać wyniki dla „bateria <img src=x>”?');
    expect(el.querySelector('img')).toBeNull();
    expect(eventOf(el, 'Widzę wyniki')).toEqual({ type: 'results-visible' });
    expect(eventOf(el, 'Nic się nie stało')).toEqual({ type: 'nothing-happened' });
  });

  it('step 4 shows the reading and asks whether it matches', () => {
    const el = panel(state('confirm', { stepNo: 4, reading }));
    expect(text(el)).toContain('Krok 4 z 7');
    expect(text(el)).toContain('Znalazłem 24 produkty.');
    expect(text(el)).toContain('Pierwszy zaznaczyłem po lewej:');
    expect(text(el)).toContain('Wyświetlacz iPhone 13 OLED');
    expect(text(el)).toContain('189,00 zł');
    expect(text(el)).toContain('Dostępny: tak');
    expect(text(el)).toContain('Czy to się zgadza z tym, co widzisz po lewej?');
    expect(eventOf(el, 'Tak')).toEqual({ type: 'yes' });
    expect(eventOf(el, 'Nie')).toEqual({ type: 'no' });
  });

  it('says how many products a badge marks as unavailable', () => {
    const el = panel(state('confirm', { reading: { ...reading, markedOut: 7 } }));
    expect(text(el)).toContain('Dostępny: tak');
    expect(text(el)).toContain('Niedostępne oznaczone plakietką: 7 z 24');
    expect(text(panel(state('confirm', { reading })))).not.toContain('plakietką');
  });

  it('counts products in Polish and leaves availability out when it is not read', () => {
    expect(text(panel(state('confirm', { reading: { ...reading, count: 1 } })))).toContain('Znalazłem 1 produkt.');
    expect(text(panel(state('confirm', { reading: { ...reading, count: 5 } })))).toContain('Znalazłem 5 produktów.');
    expect(text(panel(state('confirm', { reading: { ...reading, count: 22 } })))).toContain('Znalazłem 22 produkty.');
    expect(text(panel(state('confirm', { reading: { ...reading, count: 12 } })))).toContain('Znalazłem 12 produktów.');
    const none = panel(state('confirm', { reading: { ...reading, stock: null, hasAvailability: false } }));
    expect(text(none)).not.toContain('Dostępny');
  });

  it('asks what is wrong, with the extra answer only in the second trial', () => {
    const first = panel(state('whats-wrong', { stepNo: 4, reading }));
    expect(text(first)).toContain('Co się nie zgadza?');
    expect(eventOf(first, 'Nazwa')).toEqual({ type: 'fix', target: 'title' });
    expect(eventOf(first, 'Cena')).toEqual({ type: 'fix', target: 'price' });
    expect(eventOf(first, 'Dostępność')).toEqual({ type: 'fix', target: 'availability' });
    expect(eventOf(first, 'To nie jest pierwszy produkt')).toEqual({ type: 'fix', target: 'cards' });
    expect(button(first, 'To nie są wyniki dla tej części')).toBeUndefined();
    const second = panel(state('whats-wrong', { stepNo: 6, run: 2, reading }));
    expect(eventOf(second, 'To nie są wyniki dla tej części')).toEqual({ type: 'fix', target: 'wrong-results' });
  });

  it('asks to point at the price, names, or availability on the left', () => {
    expect(text(panel(state('pick', { pickTarget: 'price', busy: true })))).toContain('Kliknij po lewej cenę pierwszego produktu');
    expect(text(panel(state('pick', { pickTarget: 'title', busy: true })))).toContain('Kliknij po lewej nazwę pierwszego produktu');
    expect(text(panel(state('pick', { pickTarget: 'cards', busy: true })))).toContain(
      'Kliknij po lewej nazwę pierwszego produktu, potem drugiego',
    );
    const avail = panel(state('pick', { pickTarget: 'availability', busy: true }));
    expect(text(avail)).toContain('Kliknij po lewej dostępność pierwszego produktu');
    const notShown = button(avail, 'Nie widać jej na liście');
    expect(notShown && JSON.parse(notShown.dataset['event']!)).toEqual({ type: 'no-availability' });
    // Saying availability is not on the list works while the wizard waits for the click.
    expect(notShown?.disabled).toBe(false);
  });

  it('shows the "click again" message while pointing', () => {
    expect(text(panel(state('pick', { pickTarget: 'cards', busy: true, message: MSG_PICK_AGAIN })))).toContain(MSG_PICK_AGAIN);
  });

  it('step 5 asks about VAT with the amount when the store does not label it', () => {
    const el = panel(state('vat', { stepNo: 5, ask: { amountText: '189,00 zł', labelled: null, needCurrency: false } }));
    expect(text(el)).toContain('Krok 5 z 7');
    expect(text(el)).toContain('Na stronie jest 189,00 zł. Czy na fakturze płacisz tyle, czy więcej o VAT?');
    expect(eventOf(el, 'Tyle samo')).toEqual({ type: 'vat', mode: 'brutto' });
    expect(eventOf(el, 'Więcej o VAT')).toEqual({ type: 'vat', mode: 'netto' });
    expect(eventOf(el, 'Nie wiem')).toEqual({ type: 'vat', mode: 'nieznane' });
  });

  it('step 5 only confirms a VAT label the store shows', () => {
    const el = panel(state('vat', { stepNo: 5, ask: { amountText: '145,53 zł', labelled: 'netto', needCurrency: false } }));
    expect(text(el)).toContain('netto');
    expect(eventOf(el, 'Zgadza się')).toEqual({ type: 'vat', mode: 'netto' });
    expect(button(el, 'Tyle samo')).toBeUndefined();
  });

  it('step 5 asks for the currency when the price has no sign', () => {
    const el = panel(state('currency', { stepNo: 5, ask: { amountText: '189,00', labelled: null, needCurrency: true } }));
    expect(text(el)).toContain('W jakiej walucie są ceny?');
    expect(events(el)).toEqual(
      expect.arrayContaining([
        { type: 'currency', currency: 'PLN' },
        { type: 'currency', currency: 'EUR' },
        { type: 'currency', currency: 'USD' },
        { type: 'currency', currency: 'GBP' },
      ]),
    );
  });

  it('step 6 asks for another part with a field', () => {
    const el = panel(state('phrase2', { stepNo: 6 }));
    expect(text(el)).toContain('Krok 6 z 7');
    expect(text(el)).toContain('Wpisz tutaj inną część, którą ta hurtownia ma.');
    expect(el.querySelector('input[name="phrase2"]')).not.toBeNull();
    const go = button(el, 'Sprawdź');
    expect(go && JSON.parse(go.dataset['event']!)).toEqual({ type: 'phrase2' });
    expect(go?.dataset['input']).toBe('phrase2');
  });

  it('step 7 checks, then shows the summary with the name, notes and the add button', () => {
    const checking = panel(state('checking', { stepNo: 7, busy: true }));
    expect(text(checking)).toContain('Krok 7 z 7');
    expect(text(checking)).toContain('Sprawdzam…');
    const summary = panel(state('summary', { stepNo: 7, name: 'Sklep GSM', reading, notes: ['Uwaga pierwsza.', 'Uwaga druga.'] }));
    expect(el(summary, 'input[name="name"]')?.value).toBe('Sklep GSM');
    expect(text(summary)).toContain('Uwaga pierwsza.');
    expect(text(summary)).toContain('Uwaga druga.');
    expect(eventOf(summary, 'Dodaj hurtownię')).toEqual({ type: 'save' });
  });

  it('the summary gives both runs and the VAT choice', () => {
    const at = (vatMode: 'netto' | 'brutto' | 'nieznane', run1 = 24, run2 = 7) =>
      text(panel(state('summary', { stepNo: 7, name: 'S', reading, summary: { run1, run2, vatMode } })));
    expect(at('brutto')).toContain('W pierwszej próbie odczytałem 24 produkty, w drugiej 7.');
    expect(at('brutto', 1, 5)).toContain('W pierwszej próbie odczytałem 1 produkt, w drugiej 5.');
    expect(at('brutto')).toContain('Ceny: brutto');
    expect(at('netto')).toContain('Ceny: netto');
    expect(at('nieznane')).toContain('Ceny: nie wiem — będą pokazywane osobno');
  });

  it('a failure offers saving the page for diagnostics with the warning', () => {
    const el = panel(state('failed', { stepNo: 4, message: MSG_FAILED }));
    expect(text(el)).toContain('Nie umiem odczytać tej hurtowni.');
    expect(eventOf(el, 'Zapisz stronę do diagnostyki')).toEqual({ type: 'save-diagnostics' });
    expect(text(el)).toContain(MSG_DIAGNOSTICS_WARNING);
    expect(text(el).split('Nie umiem odczytać tej hurtowni.').length).toBe(2);
  });

  it('a verification on the store page is said over the step', () => {
    const el = panel(state('phrase2', { stepNo: 6, busy: true, challenge: true }));
    expect(text(el)).toContain('Hurtownia prosi o weryfikację — rozwiąż ją po lewej');
    expect(text(el)).toContain(MSG_CHALLENGE);
  });
});

const el = (root: HTMLElement, sel: string): HTMLInputElement | null => root.querySelector<HTMLInputElement>(sel);

describe('renderTeach: buttons and safety', () => {
  const all: TeachStep[] = ['address', 'login', 'search', 'point-search', 'search-sent', 'confirm', 'whats-wrong', 'pick', 'vat', 'currency', 'phrase2', 'checking', 'summary', 'failed', 'done'];

  it('offers "Przerwij dodawanie" in every step except done', () => {
    for (const step of all) {
      const p = panel(state(step, { reading, ask: { amountText: '1 zł', labelled: null, needCurrency: false } }));
      const cancel = button(p, 'Przerwij dodawanie');
      if (step === 'done') expect(cancel).toBeUndefined();
      else expect(cancel && JSON.parse(cancel.dataset['event']!)).toEqual({ type: 'cancel' });
    }
  });

  it('busy disables the answers, never the cancel', () => {
    const p = panel(state('confirm', { reading, busy: true }));
    expect(button(p, 'Tak')?.disabled).toBe(true);
    expect(button(p, 'Nie')?.disabled).toBe(true);
    expect(button(p, 'Przerwij dodawanie')?.disabled).toBe(false);
    expect(p.querySelector('input[name="name"]')).toBeNull();
    const idle = panel(state('confirm', { reading }));
    expect(button(idle, 'Tak')?.disabled).toBe(false);
  });

  it('a verification disables the answers too', () => {
    const p = panel(state('login', { name: 'X', challenge: true }));
    expect(button(p, 'Jestem zalogowany')?.disabled).toBe(true);
    expect(button(p, 'Przerwij dodawanie')?.disabled).toBe(false);
  });

  it('busy shows that the program is working', () => {
    expect(text(panel(state('search', { busy: true })))).toMatch(/Sprawdzam…|Czekaj/);
  });

  it('page text never becomes markup', () => {
    const evil = '<img src=x onerror="window.hacked=1">';
    const p = panel(state('confirm', { name: evil, reading: { ...reading, title: evil, priceText: evil } }));
    expect(p.querySelector('img')).toBeNull();
    expect(text(p)).toContain(evil);
    const s = panel(state('summary', { name: evil, reading, notes: [evil] }));
    expect(s.querySelector('img')).toBeNull();
    expect(el(s, 'input[name="name"]')?.value).toBe(evil);
    const v = panel(state('vat', { ask: { amountText: evil, labelled: null, needCurrency: false } }));
    expect(v.querySelector('img')).toBeNull();
  });

  it('never uses technical words', () => {
    for (const step of all) {
      const p = panel(state(step, { name: 'N', reading, ask: { amountText: '1 zł', labelled: null, needCurrency: true }, pickTarget: 'price' }));
      expect(text(p).toLowerCase()).not.toMatch(/selektor|url|formularz|sesj/);
    }
  });

  it('a re-render replaces the panel', () => {
    const p = document.createElement('div');
    renderTeach(p, state('address'));
    renderTeach(p, state('login', { stepNo: 2, name: 'A' }));
    expect(text(p)).not.toContain('Wklej adres hurtowni.');
    expect(p.querySelectorAll('h1, h2').length).toBeLessThanOrEqual(2);
  });
});
