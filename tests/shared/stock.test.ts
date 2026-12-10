import { expect, it } from 'vitest';
import { stockFromText } from '../../src/shared/stock';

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
