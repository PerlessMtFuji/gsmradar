import { describe, expect, it } from 'vitest';
import { buildPhoneIndex, NO_PHONES, parsePhones, type PhoneEntry, type PhoneIndex } from '../../src/shared/phones';
import { tokenize } from '../../src/shared/text';

const BASE: PhoneEntry[] = [
  ['Samsung Galaxy S23', ['SM-S911B', 'SM-S911B/DS', 'SM-S9110']],
  ['Samsung Galaxy S23+', ['SM-S916B']],
  ['Samsung Galaxy S23 FE', []],
  ['Samsung Galaxy S22 5G', []],
  ['Samsung Galaxy A14', ['SM-A145F']],
  ['Samsung Galaxy A14 5G', ['SM-A146B']],
  ['Samsung Galaxy A53 5G', ['SM-A536B']],
  ['Oppo A53', ['CPH2127']],
  ['Oppo A53 5G', ['PECM30']],
  ['Samsung Galaxy A12 (India)', ['SM-A127F']],
  ['Samsung Galaxy A12 Nacho', ['SM-A127F']],
  ['Samsung Galaxy Note20', ['SM-N980F']],
  ['Samsung Galaxy Note20 5G', ['SM-N981B']],
  ['Cubot Note 20', []],
  ['Xiaomi Redmi Note 14 4G', []],
  ['Xiaomi Redmi Note 14 5G', []],
  ['Apple iPhone 14', []],
  ['Apple iPhone SE (2022)', ['A2783', 'iPhone14', '6']],
  ['Apple iPad Pro 11 (2018)', ['1', '2', 'A1980']],
  ['vivo V17', ['1919']],
  ['Samsung S9110', []],
  ['Motorola Moto G54', ['XT2343-1']],
];
const index = buildPhoneIndex(BASE);
const withHuawei = buildPhoneIndex([...BASE, ['Huawei P30', []]]);
const names = (title: string) => index.namesInTitle(tokenize(title)).map((n) => n.join(' ')).sort();
const VARIANTS = new Set(['pro', 'max', 'mini', 'plus', 'ultra', 'fe', 'lite', 'se', '5g', '4g']);
const fakeIn = (idx: PhoneIndex, query: string, title: string) => {
  const q = tokenize(query);
  return idx.forQuery(q, q.filter((t) => /\d/.test(t) && !VARIANTS.has(t)), VARIANTS).falseNetwork(tokenize(title));
};
const fake = (query: string, title: string) => fakeIn(index, query, title);

describe('namesInTitle — codes in the title name the model', () => {
  it.each(['Płytka SM-S911B', 'Płytka SM-S911B/DS', 'Płytka S911B', 'Płytka SM-S911', 'Płytka S911', 'Płytka SMS911B'])(
    'reads a Samsung code, whole or cut, in "%s" as Galaxy S23',
    (title) => {
      expect(names(title)).toEqual(['samsung galaxy s23']);
    },
  );
  it('gives one name per code when a title lists two', () => {
    expect(names('Taśma SM-S911B / SM-S916B')).toEqual(['samsung galaxy s23', 'samsung galaxy s23 plus']);
  });
  it('gives every model that shares a code', () => {
    expect(names('Bateria SM-A127F')).toEqual(['samsung galaxy a12 india', 'samsung galaxy a12 nacho']);
  });
  it('glues two neighbouring words into a code', () => {
    expect(names('Bateria XT2343-1')).toEqual(['motorola moto g54']);
  });
  it.each([
    ['Bateria A2783', 'apple iphone se 2022'],
    ['Bateria A1980', 'apple ipad pro 11 2018'],
  ])('reads a plain code in "%s"', (title, name) => {
    expect(names(title)).toEqual([name]);
  });
  it.each(['Bateria iPhone 14', 'Bateria iPhone14'])(
    'drops a code that is two glued words of a name ("iphone14") in "%s"',
    (title) => {
      expect(names(title)).toEqual([]);
    },
  );
  it.each(['Bateria 1919 mAh', 'Zestaw 1 2 6'])('drops codes too short or without a letter in "%s"', (title) => {
    expect(names(title)).toEqual([]);
  });
  it('drops a code that is a word of another name, yet keeps its full form', () => {
    expect(names('Płytka S9110')).toEqual([]);
    expect(names('Płytka SM-S9110')).toEqual(['samsung galaxy s23']);
  });
  it.each(['Płytka S91', 'Bateria Galaxy S23'])('finds no code in "%s"', (title) => {
    expect(names(title)).toEqual([]);
  });
});

describe('forQuery().falseNetwork — 5G/4G/LTE that name no separate phone', () => {
  it('is true when the base knows only the plain model (s23)', () => {
    expect(fake('s23 usb', 'Złącze S23 5G')).toBe(true);
  });
  it('is true when the base knows only the 5G model (s22)', () => {
    expect(fake('s22 bateria', 'Bateria S22 5G')).toBe(true);
  });
  it('is false for a network pair (a14 / a14 5g)', () => {
    expect(fake('a14 bateria', 'Bateria A14 5G')).toBe(false);
  });
  it('is false when any matching entry is a pair (Oppo A53)', () => {
    expect(fake('a53 bateria', 'Bateria A53 5G')).toBe(false);
  });
  it.each([
    ['a53 bateria', 'Bateria Samsung A53 5G'],
    ['a53 bateria', 'Bateria Galaxy A53 5G'],
    ['samsung a53 bateria', 'Bateria A53 5G'],
  ])('narrows by brand words: (%s, %s) is true', (query, title) => {
    expect(fake(query, title)).toBe(true);
  });
  it.each([
    ['note 20 bateria', 'Bateria Note 20 5G'],
    ['samsung note 20 lcd', 'LCD Samsung Note 20 5G'],
  ])('matches "note 20" to Note20, a pair: (%s, %s) is false', (query, title) => {
    expect(fake(query, title)).toBe(false);
  });
  it('narrows to Cubot by the title word', () => {
    expect(fake('note 20 bateria', 'Bateria Cubot Note 20 5G')).toBe(true);
  });
  it('is false for a pair without the plain entry (Redmi Note 14 4G / 5G)', () => {
    expect(fake('redmi note 14 lcd', 'LCD Redmi Note 14 5G')).toBe(false);
  });
  it('is false for a model the base does not know', () => {
    expect(fake('x99 bateria', 'Bateria X99 5G')).toBe(false);
  });
  it.each([
    ['huawei s23 bateria', 'Bateria S23 5G'],
    ['s23 bateria', 'Bateria Huawei S23 5G'],
  ])('is false when a maker word no matching entry has is present: (%s, %s)', (query, title) => {
    expect(fakeIn(withHuawei, query, title)).toBe(false);
  });
  it('is false without a model word in the query', () => {
    expect(fake('bateria', 'Bateria S23 5G')).toBe(false);
  });
});

describe('parsePhones', () => {
  it('keeps only well-shaped entries', () => {
    expect(parsePhones([['A', ['x']], ['B'], [1, []], 'c', ['D', ['y', 2]]])).toEqual([['A', ['x']]]);
  });
  it.each([null, {}])('gives [] for %j', (raw) => {
    expect(parsePhones(raw)).toEqual([]);
  });
});

describe('NO_PHONES', () => {
  it('finds no names', () => {
    expect(NO_PHONES.namesInTitle(tokenize('Płytka SM-S911B'))).toEqual([]);
  });
  it('never calls network words false', () => {
    const q = tokenize('s23 usb');
    expect(NO_PHONES.forQuery(q, ['s23'], VARIANTS).falseNetwork(tokenize('Złącze S23 5G'))).toBe(false);
  });
});
