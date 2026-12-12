import { describe, expect, it } from 'vitest';
import lexicon from '../../resources/lexicon.default.json';
import { arrangeResults, NO_FILTERS, type ArrangeOptions } from '../../src/shared/arrange';
import { createMatcher } from '../../src/shared/filter';
import { withPartWords } from '../../src/shared/partWords';
import { PHONES } from '../../src/shared/phonesData';
import { tokenize } from '../../src/shared/text';
import type { Product } from '../../src/shared/types';

const lex = withPartWords(lexicon);
const matches = (query: string, title: string) => createMatcher(query, lex, PHONES)(title);

function offer(title: string): Product {
  return {
    storeId: 's',
    title,
    price: { amount: 100, currency: 'PLN', vatMode: 'brutto', text: '100' },
    availabilityText: '',
    inStock: true,
    url: 'https://example.test/p',
  };
}
const opts: ArrangeOptions = {
  query: 's23 usb',
  lexicon,
  compareVat: 'netto',
  onlyMatching: true,
  sort: 'price-asc',
  availableFirst: true,
  storeNames: new Map(),
  filters: NO_FILTERS,
};

describe('prawdziwa baza modeli w filtrze', () => {
  it('kod S23 przy „s23 usb” pasuje', () => {
    expect(matches('s23 usb', 'Złącze ładowania SM-S911B')).toBe(true);
  });
  it('kod S23+ przy „s23 usb” nie pasuje', () => {
    expect(matches('s23 usb', 'Złącze ładowania SM-S916B')).toBe(false);
  });
  it('kod S23 Ultra przy „s23 usb” nie pasuje', () => {
    expect(matches('s23 usb', 'Złącze ładowania SM-S918B')).toBe(false);
  });
  it('„Galaxy S23 5G” przy „s23 usb” pasuje', () => {
    expect(matches('s23 usb', 'Złącze ładowania Galaxy S23 5G')).toBe(true);
  });
  it('„S22 5G” przy „s22” pasuje', () => {
    expect(matches('s22 bateria', 'Bateria Samsung S22 5G')).toBe(true);
  });
  it('„A14 5G” przy „a14” nie pasuje', () => {
    expect(matches('a14 bateria', 'Bateria A14 5G')).toBe(false);
  });
  it('„A53 5G” przy „a53” pasuje', () => {
    expect(matches('a53 bateria', 'Bateria Samsung A53 5G')).toBe(true);
  });
  it('„Note 20 5G” przy „note 20” nie pasuje', () => {
    expect(matches('note 20 bateria', 'Bateria Samsung Note 20 5G')).toBe(false);
  });
  it('„Redmi Note 14 5G” przy „redmi note 14 4g” nie pasuje', () => {
    expect(matches('redmi note 14 4g lcd', 'LCD Redmi Note 14 5G')).toBe(false);
  });
  it('„iPhone 14” przy „iphone se” nie pasuje', () => {
    expect(matches('iphone se bateria', 'Bateria iPhone 14')).toBe(false);
  });
  it('„iPhone 14 Pro” przy „iphone 14” nie pasuje', () => {
    expect(matches('iphone 14 bateria', 'Bateria iPhone 14 Pro')).toBe(false);
  });
  it('„iPhone 14” przy „iphone 14” pasuje', () => {
    expect(matches('iphone 14 bateria', 'Bateria iPhone 14')).toBe(true);
  });
  it('„Desire 12+” przy „desire 12” nie pasuje', () => {
    expect(matches('desire 12 lcd', 'LCD HTC Desire 12+')).toBe(false);
  });

  it('numer części GH82-30480A nie jest kodem modelu', () => {
    expect(PHONES.namesInTitle(tokenize('Wyświetlacz S23 Service Pack GH82-30480A'))).toEqual([]);
  });
  it('numer baterii EB-BS912ABY nie jest kodem modelu', () => {
    expect(PHONES.namesInTitle(tokenize('Bateria EB-BS912ABY 3900 mAh'))).toEqual([]);
  });

  it('arrangeResults: ukrywa ofertę z kodem innego modelu', () => {
    const r = arrangeResults(
      [offer('Złącze ładowania SM-S911B'), offer('Złącze ładowania SM-S916B')],
      opts,
    );
    expect(r.hidden.notMatching).toBe(1);
  });
  it('arrangeResults: 500 ofert w czasie poniżej 1 s, żadna nie ukryta', () => {
    const many = Array.from({ length: 500 }, (_, i) =>
      offer(`Złącze ładowania Samsung Galaxy S23 5G SM-S911B nr ${i}`),
    );
    const t0 = performance.now();
    const r = arrangeResults(many, opts);
    const ms = performance.now() - t0;
    console.log(`500 ofert: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(1000);
    expect(r.hidden.notMatching).toBe(0);
  });
});
