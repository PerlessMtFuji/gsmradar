import { NETWORK_WORDS, NO_PHONES, type PhoneIndex } from './phones';
import { tokenize } from './text';
import type { Lexicon } from './types';

type Phrase = string[];

/** One thing the query asks for: the ways a title may say it, and the query's own word when it is a single one. */
interface Term {
  alternatives: Phrase[];
  word: string | undefined;
}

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
function queryTerms(query: string[], groups: Phrase[][]): Term[] {
  const terms: Term[] = [];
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
      terms.push({ alternatives: best.group, word: best.length === 1 ? query[i] : undefined });
      i += best.length;
    } else {
      terms.push({ alternatives: [[query[i] as string]], word: query[i] });
      i += 1;
    }
  }
  return terms;
}

/**
 * Builds a predicate telling whether a product title is what the query asks for:
 * every query term (or a synonym) must appear as whole words, and the title must
 * name the same model variant (pro/max/mini/…) as the query — no more, no less —
 * in at least one of the models it lists. With a phone base, model codes in the title
 * count as the models they name, 5G/4G/LTE are no variant where the base knows no
 * separate phone with them, and a title naming a more specific phone the base knows next to
 * the one asked for ("Edge 50 Neo" for "edge 50") is another phone.
 * With `variants: false` the words alone decide: any variant of the model will do.
 */
export function createMatcher(
  query: string,
  lexicon: Lexicon,
  phones: PhoneIndex = NO_PHONES,
  o: { variants?: boolean } = {},
): (title: string) => boolean {
  const q = phones.splitGlued(tokenize(query));
  if (q.length === 0) return () => true;

  const groups = lexicon.synonyms.map((group) => group.map((p) => tokenize(p)).filter((p) => p.length > 0));
  const variants = new Set(lexicon.variants.flatMap((v) => tokenize(v)));
  const terms = queryTerms(q, groups);
  const queryVariants = new Set(q.filter((t) => variants.has(t)));
  const modelTokens = q.filter((t) => /\d/.test(t) && !variants.has(t));
  const forQuery = phones.forQuery(q, modelTokens, variants);

  // When the base says the network words are false for a title, they are skipped as variants on both sides,
  // and a query term that is such a word need not be in the title.
  const network = new Set(NETWORK_WORDS);
  const networkVariant = (t: string) => network.has(t) && variants.has(t);
  const termsWithoutNetwork = terms.filter(
    ({ alternatives }) => !alternatives.some((p) => p.length === 1 && networkVariant(p[0] as string)),
  );
  const queryVariantsWithoutNetwork = new Set([...queryVariants].filter((t) => !network.has(t)));

  const sameVariants = (segment: string[], skipNetwork: boolean): boolean => {
    const wanted = skipNetwork ? queryVariantsWithoutNetwork : queryVariants;
    const found = new Set(segment.filter((t) => variants.has(t) && !(skipNetwork && network.has(t))));
    return found.size === wanted.size && [...found].every((v) => wanted.has(v));
  };

  return (title: string) => {
    const raw = tokenize(title);
    const all = phones.splitGlued(raw);
    // Names of the phones whose codes the title carries, as if the shop had written them out.
    const extra = phones.namesInTitle(raw).map((name) => phones.splitGlued(name));
    const withExtra = extra.length === 0 ? all : [...all, ...extra.flat()];
    const falseNetwork = forQuery.falseNetwork(withExtra);
    const pieces = [all, ...extra];
    const required = falseNetwork ? termsWithoutNetwork : terms;
    const said = ({ alternatives, word }: Term): boolean =>
      alternatives.some((p) => pieces.some((words) => containsPhrase(words, p))) ||
      (word !== undefined && forQuery.optional(word, withExtra));
    if (!required.every(said)) return false;

    // Without a model in the query ("bateria") there is nothing for a variant to belong to.
    if (modelTokens.length === 0 || o.variants === false) return true;

    const segments: string[][] = [];
    for (const segment of title.split(/[/,|;]/).map((s) => phones.splitGlued(tokenize(s)))) {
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
    // After the loop, so a name is never read as more variants of the piece before it.
    segments.push(...extra);
    let candidates = segments.filter((s) => modelTokens.every((t) => s.includes(t)));
    if (candidates.length === 0) candidates = [withExtra];
    return candidates.some((s) => sameVariants(s, falseNetwork) && !forQuery.otherPhone(s));
  };
}
