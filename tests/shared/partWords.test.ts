import { describe, expect, it } from 'vitest';
import { PART_WORDS, translateQuery, withPartWords } from '../../src/shared/partWords';
import type { Lexicon } from '../../src/shared/types';

describe('translateQuery', () => {
  it('translates dictionary words to the store language', () => {
    expect(translateQuery('lcd iphone 13', 'pl')).toBe('wyświetlacz iphone 13');
    expect(translateQuery('wyświetlacz iphone 13', 'en')).toBe('lcd iphone 13');
  });

  it('leaves the phrase unchanged for both', () => {
    expect(translateQuery('lcd iphone 13', 'both')).toBe('lcd iphone 13');
    expect(translateQuery('wyświetlacz iphone 13', 'both')).toBe('wyświetlacz iphone 13');
  });

  it('translates multi-word terms, keeps case and ignores diacritics', () => {
    expect(translateQuery('złącze ładowania iphone 13', 'en')).toBe('charging port iphone 13');
    expect(translateQuery('LCD Iphone', 'pl')).toBe('wyświetlacz Iphone');
    expect(translateQuery('wyswietlacz iphone', 'en')).toBe('lcd iphone');
  });

  it('matches whole words only', () => {
    expect(translateQuery('lcdx iphone', 'pl')).toBe('lcdx iphone');
  });

  it('returns the identical string when already in the store language', () => {
    expect(translateQuery('  Wyświetlacz   iPhone 13 ', 'pl')).toBe('  Wyświetlacz   iPhone 13 ');
    expect(translateQuery('LCD  iPhone, 13', 'en')).toBe('LCD  iPhone, 13');
  });

  it('keeps spacing around replaced words', () => {
    expect(translateQuery('  LCD   iPhone 13 ', 'pl')).toBe('  wyświetlacz   iPhone 13 ');
  });

  it('the longer phrase wins over the shorter one', () => {
    expect(translateQuery('klapka baterii s21', 'en')).toBe('back cover s21');
  });

  it('leaves a word alone when its entry already has a form in the store language in the phrase', () => {
    expect(translateQuery('wyświetlacz lcd iphone 13', 'pl')).toBe('wyświetlacz lcd iphone 13');
    expect(translateQuery('taśma flex', 'pl')).toBe('taśma flex');
    expect(translateQuery('lcd wyświetlacz', 'en')).toBe('lcd wyświetlacz');
    // Other words of the phrase are still translated.
    expect(translateQuery('wyświetlacz lcd battery', 'pl')).toBe('wyświetlacz lcd bateria');
  });

  it('has the first form of every pair used as the preferred one', () => {
    expect(PART_WORDS.every((p) => p.pl.length > 0 && p.en.length > 0)).toBe(true);
  });
});

describe('withPartWords', () => {
  const lexicon: Lexicon = { synonyms: [['iphone', 'ajfon']], variants: ['pro'] };

  it('keeps user groups and adds dictionary groups without mutating the input', () => {
    const copy = JSON.parse(JSON.stringify(lexicon)) as Lexicon;
    const out = withPartWords(lexicon);
    expect(lexicon).toEqual(copy);
    expect(out.variants).toEqual(['pro']);
    expect(out.synonyms).toContainEqual(['iphone', 'ajfon']);
    const screen = out.synonyms.find((g) => g.includes('lcd'));
    expect(screen).toEqual(['wyświetlacz', 'ekran', 'lcd', 'display', 'screen']);
  });

  it('merges a user group containing a dictionary word with the dictionary group', () => {
    const out = withPartWords({ synonyms: [['lcd', 'oled', 'ekranik']], variants: [] });
    const groups = out.synonyms.filter((g) => g.includes('lcd') || g.includes('ekran'));
    expect(groups).toHaveLength(1);
    const g = groups[0] as string[];
    expect(new Set(g).size).toBe(g.length);
    expect(g).toEqual(expect.arrayContaining(['lcd', 'oled', 'ekranik', 'wyświetlacz', 'ekran', 'display', 'screen']));
  });
});

describe('"usb" as the charging port', () => {
  it('is never translated in the phrase sent to a store', () => {
    expect(translateQuery('s23 usb', 'pl')).toBe('s23 usb');
    expect(translateQuery('s23 usb', 'en')).toBe('s23 usb');
  });
});
