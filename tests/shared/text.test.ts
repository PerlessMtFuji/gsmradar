import { describe, expect, it } from 'vitest';
import { normalize, tokenize } from '../../src/shared/text';

describe('normalize', () => {
  it('lowercases, strips diacritics and punctuation', () => {
    expect(normalize('Wyświetlacz LCD – iPhone 13 (Żółty)')).toBe('wyswietlacz lcd iphone 13 zolty');
  });
  it('collapses whitespace including nbsp', () => {
    expect(normalize('  Złącze\u00a0ładowania  ')).toBe('zlacze ladowania');
  });
});

describe('normalize keeps what tells models apart', () => {
  it('reads a plus glued to a model as the word plus', () => {
    expect(normalize('Galaxy S21+ G996')).toBe('galaxy s21 plus g996');
  });
  it('drops a plus that merely joins two things', () => {
    expect(normalize('LCD + dotyk')).toBe('lcd dotyk');
  });
  it('keeps a screen size in one piece so its digits are not model numbers', () => {
    expect(normalize('iPhone 13 6.1"')).toBe('iphone 13 6p1');
    expect(normalize('iPhone 13 Pro Max 6,7 cala')).toBe('iphone 13 pro max 6p7 cala');
  });
  it('leaves comma-separated model lists alone', () => {
    expect(normalize('iPhone 12,13')).toBe('iphone 12 13');
  });
});

describe('tokenize', () => {
  it('splits into normalized words', () => {
    expect(tokenize('LCD  iPhone-13')).toEqual(['lcd', 'iphone', '13']);
  });
  it('returns nothing for blank input', () => {
    expect(tokenize('   ')).toEqual([]);
  });
});
