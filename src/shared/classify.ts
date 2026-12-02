import { normalize } from './text';
import type { ColorFamily, Quality } from './types';

const USED = /\b(?:demont\w*|odnowion\w*|refurbished|wymienion\w* szyb\w*|grade [abc]|outlet|assembled)\b/;
// Features of replacements that pass for the word "original".
const FAKE_ORIGINAL = /\b(?:oryginaln\w* notch|org material|non oem|oem quality)\b/;
const ORIGINAL = /\b(?:oryg\w*|ory|org|ori|original\w*|genuine|oem|service pack)\b/;
// Part numbers are matched on the raw title, before normalize() removes the hyphens.
const ORIGINAL_PART_NUMBER = [/\bGH8\d-\d{5}[A-Z]?\b/i, /\b5D68C\d+/i, /\b661-\d{5}\b/];
const REPLACEMENT = /\b(?:in ?cell|soft oled|oled soft|hard oled|oled hard|aftermarket|compatible|bez logo|no logo|jk|aq7|xo7|x07|moshi|premium)\b/;

export function classifyQuality(title: string): Quality {
  const n = normalize(title);
  if (USED.test(n)) return 'uzywany';
  if (FAKE_ORIGINAL.test(n)) return 'zamiennik';
  if (ORIGINAL.test(n) || ORIGINAL_PART_NUMBER.some((re) => re.test(title))) return 'oryginal';
  if (REPLACEMENT.test(n)) return 'zamiennik';
  return 'nieznana';
}

export const COLOR_FAMILIES: readonly ColorFamily[] = [
  'czarny', 'bialy', 'szary', 'srebrny', 'niebieski', 'zielony',
  'fioletowy', 'rozowy', 'czerwony', 'zloty', 'brazowy', 'zolty',
];

const COLOR_PATTERNS: Record<ColorFamily, RegExp> = {
  czarny: /\b(?:czarn\w*|black|midnight|graphite|grafit\w*|onyx|shadow)\b/,
  bialy: /\b(?:bial\w*|white)\b/,
  szary: /\b(?:szar\w*|gr[ae]y|tytan\w*|titanium)\b/,
  srebrny: /\b(?:srebrn\w*|silver)\b/,
  niebieski: /\b(?:niebiesk\w*|blue|granat\w*|navy|blekit\w*)\b/,
  zielony: /\b(?:zielon\w*|green|mint|olive)\b/,
  fioletowy: /\b(?:fiolet\w*|violet|purple|lavender|lawend\w*)\b/,
  rozowy: /\b(?:rozow\w*|pink)\b/,
  czerwony: /\b(?:czerwon\w*|red)\b/,
  zloty: /\b(?:zlot\w*|gold)\b/,
  brazowy: /\b(?:braz\w*|brown)\b/,
  zolty: /\b(?:zolt\w*|yellow)\b/,
};

export function detectColors(title: string): ColorFamily[] {
  const n = normalize(title);
  return COLOR_FAMILIES.filter((c) => COLOR_PATTERNS[c].test(n));
}

export const QUALITY_LABELS: Record<Quality, string> = {
  oryginal: 'Oryginał',
  uzywany: 'Używany / odnowiony / outlet',
  zamiennik: 'Zamiennik',
  nieznana: 'Nie wiadomo',
};

export const QUALITY_BADGES: Record<Quality, string> = {
  oryginal: 'ORYG',
  uzywany: 'UŻYW',
  zamiennik: 'ZAM',
  nieznana: '',
};

export const COLOR_LABELS: Record<ColorFamily, string> = {
  czarny: 'czarny', bialy: 'biały', szary: 'szary', srebrny: 'srebrny', niebieski: 'niebieski', zielony: 'zielony',
  fioletowy: 'fioletowy', rozowy: 'różowy', czerwony: 'czerwony', zloty: 'złoty', brazowy: 'brązowy', zolty: 'żółty',
};
