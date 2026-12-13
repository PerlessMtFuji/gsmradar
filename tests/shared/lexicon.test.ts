import { describe, expect, it } from 'vitest';
import { addGroup, addSynonym, addVariant, cleanPhrase, removeGroup, removeSynonym, removeVariant } from '../../src/shared/lexicon';
import type { Lexicon } from '../../src/shared/types';

const lex: Lexicon = { synonyms: [['lcd', 'ekran'], ['bateria', 'akumulator']], variants: ['pro', 'max'] };

describe('cleanPhrase', () => {
  it('drops outer and doubled spaces, and anything without a letter or digit', () => {
    expect(cleanPhrase('  tylna   klapka ')).toBe('tylna klapka');
    expect(cleanPhrase(' -- ')).toBe('');
  });
});

describe('synonyms', () => {
  it('adds a phrase to its group only', () => {
    expect(addSynonym(lex, 0, ' Wyświetlacz ').synonyms).toEqual([['lcd', 'ekran', 'Wyświetlacz'], ['bateria', 'akumulator']]);
  });
  it('skips a phrase the group already says, letter case and Polish letters aside', () => {
    const withIt = addSynonym(lex, 0, 'wyswietlacz');
    expect(addSynonym(withIt, 0, 'WYŚWIETLACZ')).toBe(withIt);
    expect(addSynonym(lex, 0, '   ')).toBe(lex);
    expect(addSynonym(lex, 7, 'x')).toBe(lex);
  });
  it('removes a phrase, and the group with its last one', () => {
    expect(removeSynonym(lex, 0, 1).synonyms).toEqual([['lcd'], ['bateria', 'akumulator']]);
    expect(removeSynonym(removeSynonym(lex, 0, 1), 0, 0).synonyms).toEqual([['bateria', 'akumulator']]);
  });
  it('starts a group with its first phrase and removes a whole group', () => {
    expect(addGroup(lex, 'szybka').synonyms.at(-1)).toEqual(['szybka']);
    expect(addGroup(lex, ' ')).toBe(lex);
    expect(removeGroup(lex, 0).synonyms).toEqual([['bateria', 'akumulator']]);
  });
});

describe('variants', () => {
  it('adds each new word once', () => {
    expect(addVariant(lex, 'Pro neo  neo').variants).toEqual(['pro', 'max', 'neo']);
    expect(addVariant(lex, 'MAX')).toBe(lex);
  });
  it('removes a variant', () => {
    expect(removeVariant(lex, 0).variants).toEqual(['max']);
  });
});
