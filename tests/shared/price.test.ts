import { describe, expect, it } from 'vitest';
import { convertVat, labelledVat, parsePrice } from '../../src/shared/price';

const d = { currency: 'PLN', vatMode: 'nieznane' } as const;

describe('parsePrice', () => {
  it('reads a plain PLN price', () => {
    expect(parsePrice('129,00 zł', d)).toMatchObject({ amount: 129, currency: 'PLN', vatMode: 'nieznane' });
  });
  it('reads thousands separated by nbsp', () => {
    expect(parsePrice('1\u00a0299,00 zł', d).amount).toBe(1299);
  });
  it('reads thousands separated by dot with decimal comma', () => {
    expect(parsePrice('1.299,00 zł', d).amount).toBe(1299);
  });
  it('reads thousands separated by comma with decimal dot', () => {
    expect(parsePrice('1,299.00 zł', d).amount).toBe(1299);
  });
  it('reads a leading euro sign', () => {
    expect(parsePrice('€41.50', d)).toMatchObject({ amount: 41.5, currency: 'EUR' });
  });
  it('reads a trailing euro sign', () => {
    expect(parsePrice('41,50 €', d)).toMatchObject({ amount: 41.5, currency: 'EUR' });
  });
  it('picks up netto from the text', () => {
    expect(parsePrice('129,00 zł netto', d).vatMode).toBe('netto');
  });
  it('picks up brutto and a PLN code', () => {
    expect(parsePrice('Cena brutto: 158,67 PLN', d)).toMatchObject({ amount: 158.67, vatMode: 'brutto' });
  });
  it('reads a price without decimals', () => {
    expect(parsePrice('129 zł', d).amount).toBe(129);
  });
  it('refuses a "from" price', () => {
    expect(parsePrice('od 129,00 zł', d).amount).toBeNull();
  });
  it('refuses two prices in one text', () => {
    expect(parsePrice('159,00 zł 129,00 zł', d).amount).toBeNull();
  });
  it('keeps the raw text when there is no price', () => {
    expect(parsePrice('Zaloguj się, aby zobaczyć cenę', d)).toMatchObject({
      amount: null,
      text: 'Zaloguj się, aby zobaczyć cenę',
    });
  });
  it('returns null for empty text', () => {
    expect(parsePrice('', d).amount).toBeNull();
  });
  it('collapses whitespace in the kept text', () => {
    expect(parsePrice('  129,00\n   zł ', d).text).toBe('129,00 zł');
  });
});

describe('parsePrice refuses to guess', () => {
  it('does not glue a model number onto the price as thousands', () => {
    expect(parsePrice('iPhone 13 129,00 zł', d).amount).toBeNull();
  });
  it('still reads space-grouped thousands on their own or after a price label', () => {
    expect(parsePrice('5 129,00 zł', d).amount).toBe(5129);
    expect(parsePrice('Netto 1 299,00 zł', d).amount).toBe(1299);
    expect(parsePrice('Cena: 1 299,00 zł', d).amount).toBe(1299);
    expect(parsePrice('1 299 zł', d).amount).toBe(1299);
  });
  it('treats any "from" wording before the amount as not a price', () => {
    expect(parsePrice('Od: 129,00 zł', d).amount).toBeNull();
    expect(parsePrice('FROM €5.00', d).amount).toBeNull();
    expect(parsePrice('As low as €41.50', d).amount).toBeNull();
  });
  it('does not read "od" inside another word as "from"', () => {
    expect(parsePrice('Kod ceny 129,00 zł', d).amount).toBe(129);
  });
  it('treats a zero price as no price', () => {
    expect(parsePrice('0,00 zł', d).amount).toBeNull();
  });
  it('refuses a lone separator followed by three digits', () => {
    expect(parsePrice('129.000 zł', d).amount).toBeNull();
    expect(parsePrice('129,999 zł', d).amount).toBeNull();
    expect(parsePrice('1.299', d).amount).toBeNull();
  });
  it('still reads thousands when a decimal part settles which separator is which', () => {
    expect(parsePrice('1.299,00 zł', d).amount).toBe(1299);
    expect(parsePrice('€1,299.00', d).amount).toBe(1299);
    expect(parsePrice('1.299.000 zł', d).amount).toBe(1299000);
  });
});

describe('parsePrice with a per-unit note', () => {
  it('reads a price given per one piece (IdoSell: "44,01 zł brutto/1szt.")', () => {
    expect(parsePrice('44,01 zł brutto/1szt.', d)).toMatchObject({ amount: 44.01, currency: 'PLN', vatMode: 'brutto' });
  });
  it('reads the usual spellings of "per piece"', () => {
    for (const text of ['44,01 zł / szt.', '44,01 zł/1 szt', '44,01 zł / 1 kpl.', '€5.50 / 1 pc', '5,50 zł za 1 szt.', '5,50 zł za szt.']) {
      expect(parsePrice(text, d).amount, text).toBe(text.includes('44') ? 44.01 : 5.5);
    }
  });
  it('keeps the text as the shop wrote it', () => {
    expect(parsePrice('44,01 zł brutto/1szt.', d).text).toBe('44,01 zł brutto/1szt.');
  });
  it('refuses a price given for several pieces', () => {
    expect(parsePrice('44,01 zł / 10 szt.', d).amount).toBeNull();
    expect(parsePrice('44,01 zł/12szt.', d).amount).toBeNull();
  });
  it('refuses a piece count that is not a per-unit note', () => {
    expect(parsePrice('44,01 zł 1 szt.', d).amount).toBeNull();
    expect(parsePrice('2 szt. 44,01 zł', d).amount).toBeNull();
  });
  it('still refuses two prices around a slash', () => {
    expect(parsePrice('100,00 zł / 123,00 zł', d).amount).toBeNull();
  });
});

describe('labelledVat', () => {
  it.each([
    ['100,00 zł netto', 'netto'],
    ['100,00 zł ex. VAT', 'netto'],
    ['100,00 zł excl. VAT', 'netto'],
    ['100,00 zł bez VAT', 'netto'],
    ['123,00 zł brutto', 'brutto'],
    ['123,00 zł inc. VAT', 'brutto'],
    ['123,00 zł incl. VAT', 'brutto'],
    ['123,00 zł z VAT', 'brutto'],
  ] as const)('%s → %s', (text, vat) => {
    expect(labelledVat(text)).toBe(vat);
  });
  it('returns null for an unlabelled price', () => {
    expect(labelledVat('129,00 zł')).toBeNull();
  });
  it('returns null when the text carries both labels', () => {
    expect(labelledVat('100,00 zł netto / 123,00 zł brutto')).toBeNull();
  });
});

describe('convertVat', () => {
  it('adds 23% going netto to brutto', () => {
    expect(convertVat(100, 'netto', 'brutto')).toBe(123);
  });
  it('removes 23% going brutto to netto', () => {
    expect(convertVat(123, 'brutto', 'netto')).toBe(100);
  });
  it('leaves the amount alone when modes match', () => {
    expect(convertVat(129, 'netto', 'netto')).toBe(129);
  });
});
