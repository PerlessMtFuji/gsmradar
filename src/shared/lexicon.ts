import { normalize } from './text';
import type { Lexicon } from './types';

/** Two phrases the matcher would read the same ("Wyświetlacz" and "wyswietlacz"). */
const same = (a: string, b: string): boolean => normalize(a) === normalize(b);

/** A phrase as the user typed it, without outer and doubled spaces; empty when it carries no letter or digit. */
export function cleanPhrase(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return normalize(t) === '' ? '' : t;
}

/** The lexicon with the phrase in the group; the same object when it is empty or the group already says it. */
export function addSynonym(lexicon: Lexicon, group: number, text: string): Lexicon {
  const phrase = cleanPhrase(text);
  const words = lexicon.synonyms[group];
  if (phrase === '' || words === undefined || words.some((w) => same(w, phrase))) return lexicon;
  return { ...lexicon, synonyms: lexicon.synonyms.map((g, i) => (i === group ? [...g, phrase] : g)) };
}

/** The lexicon without one phrase of a group; a group left with no phrase goes too. */
export function removeSynonym(lexicon: Lexicon, group: number, index: number): Lexicon {
  const synonyms = lexicon.synonyms
    .map((g, i) => (i === group ? g.filter((_, j) => j !== index) : g))
    .filter((g) => g.length > 0);
  return { ...lexicon, synonyms };
}

/** A new group, started with its first phrase; the same object when the phrase is empty. */
export function addGroup(lexicon: Lexicon, text: string): Lexicon {
  const phrase = cleanPhrase(text);
  if (phrase === '') return lexicon;
  return { ...lexicon, synonyms: [...lexicon.synonyms, [phrase]] };
}

export function removeGroup(lexicon: Lexicon, group: number): Lexicon {
  return { ...lexicon, synonyms: lexicon.synonyms.filter((_, i) => i !== group) };
}

/** Variant words, one per entry: "pro max" adds both; words already there are skipped. */
export function addVariant(lexicon: Lexicon, text: string): Lexicon {
  const fresh: string[] = [];
  for (const word of cleanPhrase(text).split(' ')) {
    if (word === '' || [...lexicon.variants, ...fresh].some((v) => same(v, word))) continue;
    fresh.push(word);
  }
  return fresh.length === 0 ? lexicon : { ...lexicon, variants: [...lexicon.variants, ...fresh] };
}

export function removeVariant(lexicon: Lexicon, index: number): Lexicon {
  return { ...lexicon, variants: lexicon.variants.filter((_, i) => i !== index) };
}
