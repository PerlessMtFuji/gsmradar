import { tokenize } from './text';

export type PhoneEntry = [name: string, codes: string[]];

/** Words that name a network generation; a phone may or may not exist in a version with each. */
export const NETWORK_WORDS: readonly string[] = ['5g', '4g', 'lte'];

export interface QueryPhones {
  /** Czy przy tym tytule słowa sieci są fałszywym wariantem. `titleTokens` to słowa tytułu razem z dopisanymi nazwami. */
  falseNetwork(titleTokens: string[]): boolean;
}

export interface PhoneIndex {
  /** Słowa nazw wpisów wskazanych przez kody w tytule; jeden element na wpis, bez powtórzeń. */
  namesInTitle(titleTokens: string[]): string[][];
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

  const makers = new Set(nameTokens.map((tokens) => tokens[0]).filter((t): t is string => t !== undefined));

  return {
    namesInTitle(titleTokens) {
      const found = new Set<number>();
      for (const candidate of withGluedPairs(titleTokens)) {
        for (const i of byKey.get(candidate) ?? []) found.add(i);
      }
      return [...found].map((i) => nameTokens[i] ?? []);
    },

    forQuery(queryTokens, modelTokens, variants) {
      const never: QueryPhones = { falseNetwork: () => false };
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
      return {
        falseNetwork(titleTokens) {
          const kept = narrow(afterQuery, titleTokens);
          return kept !== null && kept.length > 0 && kept.every((i) => !inPair[i]);
        },
      };
    },
  };
}

export const NO_PHONES: PhoneIndex = buildPhoneIndex([]);
