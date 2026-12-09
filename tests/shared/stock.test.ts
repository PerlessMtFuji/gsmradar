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
