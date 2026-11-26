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

describe('tokenize', () => {
  it('splits into normalized words', () => {
    expect(tokenize('LCD  iPhone-13')).toEqual(['lcd', 'iphone', '13']);
  });
  it('returns nothing for blank input', () => {
    expect(tokenize('   ')).toEqual([]);
  });
});
