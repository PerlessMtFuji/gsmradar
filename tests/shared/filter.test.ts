import { describe, expect, it } from 'vitest';
import lexicon from '../../resources/lexicon.default.json';
import { createMatcher } from '../../src/shared/filter';
import { withPartWords } from '../../src/shared/partWords';

const m = (q: string, t: string) => createMatcher(q, lexicon)(t);

describe('createMatcher', () => {
  it('matches through a synonym', () => {
    expect(m('lcd iphone 13', 'Wyświetlacz iPhone 13 Incell')).toBe(true);
  });
  it('hides a variant the query did not ask for', () => {
    expect(m('lcd iphone 13', 'LCD iPhone 13 Pro Max')).toBe(false);
  });
  it('hides a longer variant than the one asked for', () => {
    expect(m('iphone 13 pro', 'LCD iPhone 13 Pro Max')).toBe(false);
  });
  it('keeps the exact variant asked for', () => {
    expect(m('iphone 13 pro', 'LCD iPhone 13 Pro')).toBe(true);
  });
  it('matches model numbers as whole words', () => {
    expect(m('iphone 13', 'Bateria iPhone 130')).toBe(false);
  });
  it('keeps a multi-model title when one listed model fits', () => {
    expect(m('lcd iphone 13', 'LCD iPhone 13 / 13 Pro')).toBe(true);
  });
  it('keeps a multi-model title for the variant it lists', () => {
    expect(m('lcd iphone 13 pro', 'LCD iPhone 13 / 13 Pro')).toBe(true);
  });
  it('hides a multi-model title that lacks the asked variant', () => {
    expect(m('lcd iphone 13 mini', 'LCD iPhone 13 / 13 Pro')).toBe(false);
  });
  it('matches a single word against a multi-word synonym in the title', () => {
    expect(m('klapka s21', 'Back cover Samsung S21 czarna')).toBe(true);
  });
  it('matches a multi-word query phrase against its synonym', () => {
    expect(m('obudowa tylna s21', 'Klapka Samsung S21')).toBe(true);
  });
  it('treats 5g as a variant', () => {
    expect(m('bateria a52', 'Akumulator Samsung A52 5G')).toBe(false);
  });
  it('keeps 5g when asked for', () => {
    expect(m('bateria a52 5g', 'Akumulator Samsung A52 5G')).toBe(true);
  });
  it('requires every query word', () => {
    expect(m('lcd iphone 13', 'Etui iPhone 13')).toBe(false);
  });
  it('tells S21 from S21+', () => {
    expect(m('lcd s21', 'LCD Samsung Galaxy S21+ G996')).toBe(false);
    expect(m('lcd s21+', 'LCD Samsung Galaxy S21+ G996')).toBe(true);
  });
  it('does not take a screen size for a model number', () => {
    expect(m('lcd iphone 6', 'LCD iPhone 13 6.1"')).toBe(false);
    expect(m('lcd iphone 7', 'LCD iPhone 13 Pro Max 6,7 cala')).toBe(false);
  });
  it('does not judge variants when the query names no model', () => {
    expect(m('bateria', 'Bateria iPhone 13 Pro')).toBe(true);
    expect(m('lcd', 'LCD Samsung A52 5G')).toBe(true);
  });
  it('reads "4G/5G" as two variants of the same model', () => {
    expect(m('lcd a52 5g', 'LCD Samsung A52 4G/5G')).toBe(true);
    expect(m('lcd a52 4g', 'LCD Samsung A52 4G/5G')).toBe(true);
    expect(m('lcd a52', 'LCD Samsung A52 4G/5G')).toBe(false);
  });
  it('reads "13 Pro / Pro Max" as two variants of the same model', () => {
    expect(m('lcd iphone 13 pro max', 'LCD iPhone 13 Pro / Pro Max')).toBe(true);
    expect(m('lcd iphone 13', 'LCD iPhone 13 Pro / Pro Max')).toBe(false);
  });
  it('lets everything through for an empty query', () => {
    expect(m('', 'cokolwiek')).toBe(true);
  });
});

describe('"usb" in the query', () => {
  const matches = createMatcher('s23 usb', withPartWords({ synonyms: [], variants: ['plus', 'ultra', 'fe'] }));

  it.each(['Złącze ładowania Samsung Galaxy S23', 'Gniazdo ładowania S23', 'Charging port Galaxy S23', 'Płytka USB S23'])(
    'matches the charging port however the title names it: %s',
    (title) => expect(matches(title)).toBe(true),
  );

  it.each(['Złącze ładowania Galaxy S23 Ultra', 'Płytka USB Galaxy S23+', 'Bateria Galaxy S23'])(
    'still hides another variant or another part: %s',
    (title) => expect(matches(title)).toBe(false),
  );
});
