import { tokenize } from './text';
import type { Lexicon } from './types';

type Phrase = string[];

function containsPhrase(tokens: string[], phrase: Phrase): boolean {
  for (let i = 0; i + phrase.length <= tokens.length; i++) {
    if (phrase.every((word, j) => tokens[i + j] === word)) return true;
  }
  return false;
}

function startsWithPhrase(tokens: string[], at: number, phrase: Phrase): boolean {
  return phrase.every((word, j) => tokens[at + j] === word);
}

/** Splits the query into terms; a term that belongs to a synonym group carries the whole group as alternatives. */
function queryTerms(query: string[], groups: Phrase[][]): Phrase[][] {
  const terms: Phrase[][] = [];
  let i = 0;
  while (i < query.length) {
    let best: { length: number; group: Phrase[] } | undefined;
    for (const group of groups) {
      for (const phrase of group) {
        if (phrase.length > (best?.length ?? 0) && startsWithPhrase(query, i, phrase)) {
          best = { length: phrase.length, group };
        }
      }
    }
    if (best) {
      terms.push(best.group);
      i += best.length;
    } else {
      terms.push([[query[i] as string]]);
      i += 1;
    }
  }
  return terms;
}

/**
 * Builds a predicate telling whether a product title is what the query asks for:
 * every query term (or a synonym) must appear as whole words, and the title must
 * name the same model variant (pro/max/mini/…) as the query — no more, no less —
 * in at least one of the models it lists.
 */
export function createMatcher(query: string, lexicon: Lexicon): (title: string) => boolean {
  const q = tokenize(query);
  if (q.length === 0) return () => true;

  const groups = lexicon.synonyms.map((group) => group.map((p) => tokenize(p)).filter((p) => p.length > 0));
  const variants = new Set(lexicon.variants.flatMap((v) => tokenize(v)));
  const terms = queryTerms(q, groups);
  const queryVariants = new Set(q.filter((t) => variants.has(t)));
  const modelTokens = q.filter((t) => /\d/.test(t) && !variants.has(t));

  const sameVariants = (segment: string[]): boolean => {
    const found = new Set(segment.filter((t) => variants.has(t)));
    return found.size === queryVariants.size && [...found].every((v) => queryVariants.has(v));
  };

  return (title: string) => {
    const all = tokenize(title);
    if (!terms.every((alternatives) => alternatives.some((p) => containsPhrase(all, p)))) return false;

    // Without a model in the query ("bateria") there is nothing for a variant to belong to.
    if (modelTokens.length === 0) return true;

    const segments: string[][] = [];
    for (const segment of title.split(/[/,|;]/).map((s) => tokenize(s))) {
      const previous = segments[segments.length - 1];
      if (segment.length === 0) continue;
      // "A52 4G/5G", "13 Pro / Pro Max": a piece made only of variant words is another
      // variant of the model named just before it.
      if (previous && segment.every((t) => variants.has(t))) {
        segments.push([...previous.filter((t) => !variants.has(t)), ...segment]);
      } else {
        segments.push(segment);
      }
    }
    let candidates = segments.filter((s) => modelTokens.every((t) => s.includes(t)));
    if (candidates.length === 0) candidates = [all];
    return candidates.some(sameVariants);
  };
}
