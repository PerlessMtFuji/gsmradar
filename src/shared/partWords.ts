import type { QueryLang } from './shipping';
import { normalize, tokenize } from './text';
import type { Lexicon } from './types';

/** Pierwsze słowo to forma wysyłana do sklepu w danym języku. */
export const PART_WORDS: readonly { pl: string[]; en: string[] }[] = [
  { pl: ['wyświetlacz', 'ekran'], en: ['lcd', 'display', 'screen'] },
  { pl: ['bateria', 'akumulator'], en: ['battery'] },
  { pl: ['klapka', 'klapka baterii', 'tylna klapka'], en: ['back cover', 'battery cover'] },
  { pl: ['złącze ładowania', 'gniazdo ładowania'], en: ['charging port', 'charge connector'] },
  { pl: ['taśma'], en: ['flex'] },
  { pl: ['szybka', 'szkło'], en: ['glass', 'lens'] },
  { pl: ['głośnik'], en: ['speaker'] },
  { pl: ['aparat', 'kamera'], en: ['camera'] },
  { pl: ['ramka', 'korpus'], en: ['frame'] },
  { pl: ['obudowa'], en: ['housing'] },
  { pl: ['mikrofon'], en: ['microphone'] },
  { pl: ['wibracja'], en: ['vibrator'] },
  { pl: ['klej'], en: ['adhesive'] },
  { pl: ['antena'], en: ['antenna'] },
];

/**
 * Words that stand for a dictionary entry only when titles are matched; the phrase sent to a store keeps them.
 * "usb" is how the charging port is asked for ("s23 usb"), while shops call it by its full name.
 * "moto" is how a Motorola is asked for ("moto edge 70"), while shops write "Motorola Edge 70" as often as
 * "Motorola Moto Edge 70" — and the other way round for "motorola g54" against "Moto G54".
 * "RedMagic" and "Pocophone" are one name each that shops also write as "Red Magic" and "Poco".
 */
export const MATCH_ONLY: readonly string[][] = [
  ['usb', 'złącze ładowania', 'gniazdo ładowania', 'charging port', 'charge connector'],
  ['moto', 'motorola'],
  ['redmagic', 'red magic'],
  ['poco', 'pocophone'],
];

interface Word {
  token: string;
  start: number;
  end: number;
}

function wordsOf(query: string): Word[] {
  const words: Word[] = [];
  for (const m of query.matchAll(/[\p{L}\p{N}]+/gu)) {
    const token = normalize(m[0]);
    if (token !== '') words.push({ token, start: m.index, end: m.index + m[0].length });
  }
  return words;
}

/**
 * Fraza dla sklepu: słowa ze słownika w drugim języku zamienione na pierwszą formę w `lang`. 'both' → bez zmian.
 * Hasło, które ma już w frazie formę w `lang` („wyświetlacz lcd” dla `pl`), zostaje bez zmian, żeby nie podwajać słowa.
 */
export function translateQuery(query: string, lang: QueryLang): string {
  if (lang === 'both') return query;
  const from = lang === 'pl' ? 'en' : 'pl';
  const words = wordsOf(query);
  const has = (tokens: string[]): boolean =>
    words.some((_, i) => tokens.every((t, j) => words[i + j]?.token === t));

  const rules: { tokens: string[]; target: string }[] = [];
  for (const entry of PART_WORDS) {
    if (entry[lang].some((phrase) => has(tokenize(phrase)))) continue;
    const target = entry[lang][0] as string;
    for (const phrase of entry[from]) rules.push({ tokens: tokenize(phrase), target });
  }

  let out = '';
  let copied = 0;
  let i = 0;
  while (i < words.length) {
    let best: { length: number; target: string } | undefined;
    for (const r of rules) {
      if (r.tokens.length > (best?.length ?? 0) && r.tokens.every((t, j) => words[i + j]?.token === t)) {
        best = { length: r.tokens.length, target: r.target };
      }
    }
    if (best) {
      const last = words[i + best.length - 1] as Word;
      out += query.slice(copied, (words[i] as Word).start) + best.target;
      copied = last.end;
      i += best.length;
    } else {
      i += 1;
    }
  }
  return out + query.slice(copied);
}

/** Lexicon użytkownika z dołożonymi grupami słownika (pl ∪ en każdej pary) i słowami tylko do dopasowania. */
export function withPartWords(lexicon: Lexicon): Lexicon {
  type Group = { phrases: string[]; keys: Set<string> };
  const make = (phrases: string[]): Group => ({ phrases, keys: new Set(phrases.map((p) => tokenize(p).join(' '))) });

  const groups: Group[] = lexicon.synonyms.map((g) => make([...g]));
  for (const phrases of [...PART_WORDS.map((entry) => [...entry.pl, ...entry.en]), ...MATCH_ONLY]) {
    let merged = make([...phrases]);
    // Merge into one every group (user's or dictionary's) that shares a phrase.
    for (let k = groups.length - 1; k >= 0; k--) {
      const g = groups[k] as Group;
      if ([...merged.keys].some((key) => g.keys.has(key))) {
        const seen = new Set(g.keys);
        const extra = merged.phrases.filter((p) => !seen.has(tokenize(p).join(' ')));
        merged = make([...g.phrases, ...extra]);
        groups.splice(k, 1);
      }
    }
    groups.push(merged);
  }
  return { ...lexicon, synonyms: groups.map((g) => g.phrases) };
}
