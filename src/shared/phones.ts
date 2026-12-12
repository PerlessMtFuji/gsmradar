import { tokenize } from './text';

export type PhoneEntry = [name: string, codes: string[]];

/** Words that name a network generation; a phone may or may not exist in a version with each. */
export const NETWORK_WORDS: readonly string[] = ['5g', '4g', 'lte'];

/** Name words that make a separate entry in the base but not a separate part: "Nokia 215 Dual SIM". */
const SAME_PART: ReadonlySet<string> = new Set(['dual', 'sim', 'duos', 'ds', 'nfc', 'global']);

/** What a title may say next to a model without naming another phone: "Reno4 z ramką", "A52 2 szt". */
const SAYS_NOTHING = /^(?:[aiouwz]|\d{1,3})$/;

/** How far from the model's number a word still belongs to the phone's name. */
const NAME_REACH = 3;

/** A word a longer name adds, and whether it stands after the model's number in that name ("neo") or before ("note"). */
interface Added {
  word: string;
  after: boolean;
}

export interface QueryPhones {
  /** Czy przy tym tytule słowa sieci są fałszywym wariantem. `titleTokens` to słowa tytułu razem z dopisanymi nazwami. */
  falseNetwork(titleTokens: string[]): boolean;
  /**
   * Whether the query word `word` may be missing from this title: every phone the query can mean has it
   * ("samsung", "galaxy" for "samsung galaxy s23"), and the title's own words point at those phones only.
   */
  optional(word: string, titleTokens: string[]): boolean;
  /**
   * Whether this piece of a title names a more specific phone than the query does, where the base knows both:
   * "Edge 50 Neo" for "edge 50". With no phone of exactly the asked name in the base, nothing is another phone.
   */
  otherPhone(segmentTokens: string[]): boolean;
}

export interface PhoneIndex {
  /** Słowa nazw wpisów wskazanych przez kody w tytule; jeden element na wpis, bez powtórzeń. */
  namesInTitle(titleTokens: string[]): string[][];
  /** "reno10" → "reno", "10": a name word glued to the number after it is written apart, as most shops do. */
  splitGlued(tokens: string[]): string[];
  /** `modelTokens`: słowa zapytania z cyfrą, niebędące wariantami; `variants`: słowa-warianty użytkownika. */
  forQuery(queryTokens: string[], modelTokens: string[], variants: ReadonlySet<string>): QueryPhones;
}

/** Wpisy o złym kształcie pomija; cokolwiek innego niż tablica daje []. */
export function parsePhones(raw: unknown): PhoneEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: PhoneEntry[] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length !== 2) continue;
    const [name, codes] = item as unknown[];
    if (typeof name !== 'string' || !Array.isArray(codes) || !codes.every((c) => typeof c === 'string')) continue;
    entries.push([name, codes as string[]]);
  }
  return entries;
}

// "SM-S911B" and its kin: sm, a letter and three digits (the core), then the rest.
const SAMSUNG_CODE = /^sm([a-z]\d{3})([a-z0-9]*)$/;

/** The keys a code is found by in a title: "SM-S911B/DS" → sms911b, s911b, sms911, s911. */
function codeKeys(code: string): string[] {
  const key = (code.split('/')[0] ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const valid = (k: string) => k.length >= 5 && /[a-z]/.test(k) && /\d/.test(k);
  const keys = valid(key) ? [key] : [];
  const samsung = SAMSUNG_CODE.exec(key);
  if (samsung) {
    const core = samsung[1] ?? '';
    const rest = samsung[2] ?? '';
    keys.push(...[core + rest, `sm${core}`].filter(valid), core);
  }
  return keys;
}

/** Every word and every two neighbouring words glued: "sm" + "s911b", "xt2343" + "1". */
function withGluedPairs(tokens: string[]): string[] {
  const out = [...tokens];
  for (let i = 1; i < tokens.length; i++) out.push(`${tokens[i - 1]}${tokens[i]}`);
  return out;
}

export function buildPhoneIndex(entries: PhoneEntry[]): PhoneIndex {
  const nameTokens = entries.map(([name]) => tokenize(name));

  // A key that is a word of any name, or two glued words of one, is a name rather than a code.
  const nameWords = new Set(nameTokens.flatMap(withGluedPairs));
  const byKey = new Map<string, number[]>();
  entries.forEach(([, codes], i) => {
    for (const key of new Set(codes.flatMap(codeKeys))) {
      if (nameWords.has(key)) continue;
      const list = byKey.get(key);
      if (list) list.push(i);
      else byKey.set(key, [i]);
    }
  });

  // Entries whose names differ only in network words form a pair: A14 and A14 5G, Note 14 4G and 5G.
  const network = new Set(NETWORK_WORDS);
  const baseKey = (tokens: string[]) => tokens.filter((t) => !network.has(t)).join(' ');
  const spellings = new Map<string, Set<string>>();
  for (const tokens of nameTokens) {
    const base = baseKey(tokens);
    const set = spellings.get(base) ?? new Set<string>();
    set.add(tokens.join(' '));
    spellings.set(base, set);
  }
  const inPair = nameTokens.map((tokens) => (spellings.get(baseKey(tokens))?.size ?? 0) >= 2);

  // Words a number may be glued to: every word of a name, and what stands before the number in "reno10".
  const GLUED = /^([a-z]{3,})(\d[a-z0-9]*)$/;
  const gluable = new Set<string>();
  for (const tokens of nameTokens) {
    for (const t of tokens) {
      if (t.length >= 3 && /^[a-z]+$/.test(t)) gluable.add(t);
      const glued = GLUED.exec(t);
      if (glued?.[1]) gluable.add(glued[1]);
    }
  }
  const splitGlued = (tokens: string[]): string[] =>
    tokens.flatMap((t) => {
      const glued = GLUED.exec(t);
      return glued?.[1] && glued[2] && gluable.has(glued[1]) ? [glued[1], glued[2]] : [t];
    });
  const splitNames = nameTokens.map(splitGlued);

  const makers = new Set(nameTokens.map((tokens) => tokens[0]).filter((t): t is string => t !== undefined));

  return {
    namesInTitle(titleTokens) {
      const found = new Set<number>();
      for (const candidate of withGluedPairs(titleTokens)) {
        for (const i of byKey.get(candidate) ?? []) found.add(i);
      }
      return [...found].map((i) => nameTokens[i] ?? []);
    },

    splitGlued,

    forQuery(queryTokens, modelTokens, variants) {
      const never: QueryPhones = { falseNetwork: () => false, optional: () => false, otherPhone: () => false };
      if (modelTokens.length === 0) return never;

      // Step 1: entries naming every model word, on its own or glued to the query word before it ("note" + "20").
      const forms = modelTokens.map((t) => {
        const set = new Set([t]);
        queryTokens.forEach((q, i) => {
          const before = queryTokens[i - 1];
          if (q === t && before !== undefined) set.add(before + t);
        });
        return set;
      });
      const matching = nameTokens.flatMap((tokens, i) =>
        forms.every((set) => tokens.some((t) => set.has(t))) ? [i] : [],
      );
      if (matching.length === 0) return never;

      // The words each matching entry "has": its own, and w for every w + model word in it ("note" of "note20").
      const has = new Map<number, Set<string>>();
      const anyHas = new Set<string>();
      for (const i of matching) {
        const words = new Set<string>();
        for (const t of nameTokens[i] ?? []) {
          words.add(t);
          for (const m of modelTokens) if (t.length > m.length && t.endsWith(m)) words.add(t.slice(0, -m.length));
        }
        has.set(i, words);
        for (const w of words) anyHas.add(w);
      }

      const models = new Set(modelTokens);
      /** Narrows `kept` by each word in turn; null when a maker word no matching entry has turns up. */
      const narrow = (kept: number[], words: string[]): number[] | null => {
        for (const w of words) {
          if (!anyHas.has(w)) {
            if (makers.has(w)) return null;
            continue;
          }
          if (models.has(w) || variants.has(w)) continue;
          const left = kept.filter((i) => has.get(i)?.has(w));
          if (left.length > 0) kept = left;
        }
        return kept;
      };

      const afterQuery = narrow(matching, queryTokens);
      if (afterQuery === null) return never;

      // What a longer name adds to a shorter one among the phones the query can mean: "neo" of "Edge 50 Neo"
      // over "Edge 50". Words the query has itself, variant and network words (judged elsewhere) and words
      // that do not change the part do not count. Worked out on first use; a query as wide as "5" is left alone.
      let additions: Added[][] | undefined;
      const findAdditions = (): Added[][] => {
        if (afterQuery.length > 600) return [];
        const asked = new Set(queryTokens);
        const named = afterQuery.map((i) => (splitNames[i] ?? []).filter((w) => !network.has(w)));
        const sets = named.map((tokens) => new Set(tokens));
        const found = new Map<string, Added[]>();
        named.forEach((tokens, k) => {
          const longer = sets[k] as Set<string>;
          const number = tokens.findIndex((w) => models.has(w));
          for (const shorter of sets) {
            if (shorter.size >= longer.size || ![...shorter].every((w) => longer.has(w))) continue;
            const added = [...longer].filter((w) => !shorter.has(w));
            if (added.some((w) => asked.has(w))) continue;
            const telling = added.filter((w) => !variants.has(w) && !SAME_PART.has(w));
            if (telling.length === 0 || telling.every((w) => SAYS_NOTHING.test(w))) continue;
            const withSide = telling.map((word) => ({ word, after: tokens.indexOf(word) > number }));
            found.set(withSide.map((x) => `${x.word}${x.after ? '>' : '<'}`).join(' '), withSide);
          }
        });
        return [...found.values()];
      };

      return {
        falseNetwork(titleTokens) {
          const kept = narrow(afterQuery, titleTokens);
          if (kept === null || kept.length === 0) return false;
          // Of the phones left, the ones the query and the title name in full, and of those the most exactly
          // named: "Honor 400 5G" is the Honor 400, whatever pair the Honor 400 Smart has. Words all of them
          // share (maker, series) and network words say nothing about which one it is.
          const said = new Set([...queryTokens, ...titleTokens]);
          const shared = (w: string) => kept.every((i) => splitNames[i]?.includes(w));
          const score = (i: number): number => {
            const own = (splitNames[i] ?? []).filter((w) => !network.has(w) && !shared(w));
            return own.every((w) => said.has(w)) ? own.length : -1;
          };
          const scores = kept.map(score);
          const best = Math.max(...scores);
          const named = best < 0 ? kept : kept.filter((_, k) => scores[k] === best);
          return named.every((i) => !inPair[i]);
        },
        otherPhone(segmentTokens) {
          additions ??= findAdditions();
          if (additions.length === 0) return false;
          // A word counts only where the name would have it: close to the model's number and on the same
          // side of it. "Taśma power Moto G10" is not the "Moto G10 Power".
          const numbers = segmentTokens.flatMap((t, at) => (models.has(t) ? [at] : []));
          const says = ({ word, after }: Added): boolean =>
            segmentTokens.some(
              (t, at) =>
                t === word &&
                numbers.some((n) => (after ? at > n && at - n <= NAME_REACH : at < n && n - at <= NAME_REACH)),
            );
          return additions.some((words) => words.every(says));
        },
        optional(word, titleTokens) {
          if (models.has(word) || variants.has(word)) return false;
          if (!afterQuery.every((i) => has.get(i)?.has(word))) return false;
          // The title must point, by its own words, at phones the query means and at no other: "Galaxy A14"
          // is not the "acer iconia a14", "Xiaomi 13" is not the "redmi note 13", and a bare "A52" could be
          // Samsung's or Oppo's.
          const named = narrow(matching, titleTokens);
          if (named === null) return false;
          const asked = new Set(afterQuery);
          return named.every((i) => asked.has(i));
        },
      };
    },
  };
}

export const NO_PHONES: PhoneIndex = buildPhoneIndex([]);
