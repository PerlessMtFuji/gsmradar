import { expect, it } from 'vitest';
import { STOCK_LABELS, stockFromText, stockLevel } from '../../src/shared/stock';

it.each([
  ['Brak', false], ['Produkt niedostępny', false], ['Wyprzedane', false], ['Out of stock', false],
  ['Notify Me', false], ['Powiadom o dostępności', false], ['0', false], ['0 szt.', false],
  ['Dostępny', true], ['W magazynie', true], ['Dużo na stanie', true], ['In stock', true], ['3', true], ['12 szt.', true],
  ['Dostępność: 0 szt.', false], ['Stan: 0 szt.', false], ['Nie ma na stanie', false], ['Nie ma w magazynie', false],
  ['Not available', false], ['Not in stock', false], ['Dostępny: brak', false],
  ['Dostępność: 5 szt.', true], ['Stan: 12', true], ['Na stanie 3 pcs', true],
  ['', null], ['Wysyłka 24h', null],
])('%s → %s', (text, expected) => expect(stockFromText(text)).toBe(expected));

// The unit a price is given for ("44,01 zł brutto/1szt.") says nothing about stock.
it.each([
  ['/1szt.', null], ['/ szt.', null], ['44,01 zł brutto/1szt.', null], ['za 1 szt.', null],
  ['Dostępny /1szt.', true], ['Brak /1szt.', false], ['Na stanie 5 szt. / 1 szt.', true],
])('per-unit note: %s → %s', (text, expected) => expect(stockFromText(text)).toBe(expected));

// A label with no value ("Dostępność:" with the level drawn as an icon) says nothing about stock.
it.each([
  ['Dostępność:', null], ['Dostępność', null], ['Dostępność :', null], ['Stan magazynowy:', null],
  ['Availability:', null], ['Stock:', null], ['  Dostępność:  ', null],
  ['Dostępność: dostępny', true], ['Dostępność: brak', false], ['Stock: in stock', true],
])('bare label: %s → %s', (text, expected) => expect(stockFromText(text)).toBe(expected));

// Only the value after an availability label can say "in stock"; the label word itself ("Dostępność") never does.
it.each([
  ['Dostępność: Na zamówienie', null], ['Dostępność: Dostępny', true], ['Dostępność: Niedostępny', false],
  ['Availability: on request', null], ['Stan: 5 szt.', true], ['Stan', null], ['Stock', null],
  ['Dostępność: 48 godzin', null], ['Dostępność Zapytaj', null], ['Stan magazynowy: Wkrótce', null],
  ['Sprawdź dostępność', null], ['Stan: na stanie', true], ['Stock: available', true],
])('labelled value: %s → %s', (text, expected) => expect(stockFromText(text)).toBe(expected));

// One of five levels for the list, whatever wording the shop used.
it.each([
  [true, 'Dużo na stanie', 'available'], [true, 'jest', 'available'], [true, '', 'available'], [null, 'dostępne', 'available'],
  [true, 'Ostatnie sztuki', 'last'], [true, 'Ostatnie szt.', 'last'], [true, 'Ilość ograniczona', 'last'],
  [true, 'Mało na stanie', 'last'], [null, 'low stock', 'last'],
  // What the shop's own flag says wins over the wording; a negation is never "available".
  [false, 'Ostatnie sztuki', 'out'], [false, '', 'out'], [null, 'Nie ma na stanie', 'out'], [null, 'niedostępny', 'out'],
  [null, '', 'unknown'], [null, 'Dostępność: 48 godzin', 'delayed'],
] as const)('level: %s, "%s" → %s', (inStock, text, level) => expect(stockLevel(inStock, text).level).toBe(level));

it('keeps the count the shop gives, and takes neither a lead time nor a price unit for one', () => {
  expect(stockLevel(true, 'Dostępność: 5 szt.')).toEqual({ level: 'available', count: 5 });
  expect(stockLevel(true, '12 szt.').count).toBe(12);
  expect(stockLevel(true, '48 godzin').count).toBeNull();
  expect(stockLevel(true, 'Dostępny /1szt.').count).toBeNull();
  expect(stockLevel(false, '0 szt.')).toEqual({ level: 'out', count: null });
});

it('names the five levels', () => {
  expect(STOCK_LABELS).toEqual({ available: 'Dostępne', last: 'Ostatnie sztuki', delayed: 'Na zamówienie', out: 'Brak', unknown: '—' });
});

// A number that is not a count of pieces is never shown as one: lead-time ranges, warehouse numbers.
it.each(['Dostępność: 1-3 dni', 'Stan: 2-3 dni robocze', 'Magazyn 2: dostępny', 'Dostępność: 24/48 h', 'Stan: 2–5 dni'])(
  'takes no count from "%s"',
  (text) => expect(stockLevel(true, text).count).toBeNull(),
);

it('reads "sztuk" as pieces', () => {
  expect(stockLevel(true, 'Dostępne 5 sztuk')).toEqual({ level: 'available', count: 5 });
});

// "Last pieces" wording only: a word that merely contains it, a lead time or a date is not a low stock.
it.each([
  [true, 'Ilość nieograniczona', 'available'], [true, 'Niemało na stanie', 'available'],
  [true, 'Ostatnia dostawa: 10.12', 'available'], [true, 'Last update 2 days ago', 'available'],
  [null, 'Available in a few days', 'delayed'], [true, 'Unlimited', 'available'],
  [true, 'Ostatnia sztuka', 'last'], [true, 'Ostatni egzemplarz', 'last'], [true, 'Na wyczerpaniu', 'last'],
  [true, 'Last pieces', 'last'], [true, 'Only 2 left', 'last'], [true, 'Few left', 'last'], [true, 'Limited stock', 'last'],
  [true, 'Niewielka ilość', 'last'],
] as const)('low-stock wording: %s, "%s" → %s', (inStock, text, level) => expect(stockLevel(inStock, text).level).toBe(level));

// The shop's own words for "plenty", "at hand" and "sent within a day" after the label mean in stock.
it.each(['Dostępność: duża', 'Dostępność: od ręki', 'Dostępność: 24h', 'Dostępność: Tak', 'Stan magazynowy: wysoki', 'Dostępność: 24/48 h'])(
  '"%s" is in stock',
  (text) => {
    expect(stockFromText(text)).toBe(true);
    expect(stockLevel(stockFromText(text), text).level).toBe('available');
  },
);
it('"Dostępność: mała" is in stock, but not much of it', () => {
  expect(stockLevel(stockFromText('Dostępność: mała'), 'Dostępność: mała').level).toBe('last');
});

// Goods to wait for are a level of their own, with the wait in words, even when the shop's flag says "in stock".
it.each([
  [null, 'Dostępność: 2-3 dni', 'Za 2–3 dni'], [true, 'Dostępność: 2-3 dni', 'Za 2–3 dni'], [true, 'Dostępny za 5 dni', 'Za 5 dni'],
  [null, 'Stan: 1 tydzień', 'Za 1 tydzień'], [null, 'Dostawa 2-3 tygodnie', 'Za 2–3 tygodnie'], [null, '48 godzin', 'Za 48 godz.'],
  [null, 'Delivery 3-5 days', 'Za 3–5 dni'], [null, 'Dostępność: Na zamówienie', 'Na zamówienie'], [null, 'Dostępny wkrótce', 'Wkrótce'],
] as const)('wait: %s, "%s" → %s', (inStock, text, wait) => {
  expect(stockFromText(text)).toBeNull();
  expect(stockLevel(inStock, text)).toMatchObject({ level: 'delayed', wait });
});
it('a wait does not bring back what the shop says it does not have', () => {
  expect(stockLevel(null, 'Niedostępny, dostawa za 7 dni').level).toBe('out');
  expect(stockLevel(false, 'Dostępność: 2-3 dni').level).toBe('out');
});
it('takes no wait from a date in the past or a same-day dispatch', () => {
  expect(stockLevel(true, 'Aktualizacja 2 dni temu').level).toBe('available');
  expect(stockLevel(true, 'Wysyłka 24h').level).toBe('available');
  expect(stockLevel(true, 'Wysyłka w 1 dzień').level).toBe('available');
});
it.each(['Oczekiwanie na dostawę', 'Zamówione - oczekujemy na dostawę'])('"%s": the store has none to sell', (text) => {
  expect(stockLevel(stockFromText(text), text).level).toBe('out');
});
