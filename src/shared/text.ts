// A screen size: "6.1" anywhere, or "6,7" when an inch mark or word follows. A bare "12,13" is a list of models.
const SCREEN_SIZE = /(\d+)(?:\.(\d{1,2})(?!\d)|,(\d{1,2})(?=\s*(?:"|''|”|″|cal|inch|in\b)))/g;

/**
 * Lowercase, strip diacritics, turn anything non-alphanumeric into single spaces — while keeping
 * the two things that tell phone models apart: "S21+" becomes "s21 plus", and a screen size
 * ("6.1") stays one token ("6p1") so its digits cannot pass for a model number.
 */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(SCREEN_SIZE, (_m, whole: string, afterDot?: string, afterComma?: string) => `${whole}p${afterDot ?? afterComma}`)
    .replace(/([a-z0-9])\+(?![a-z0-9])/g, '$1 plus ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function tokenize(s: string): string[] {
  const n = normalize(s);
  return n === '' ? [] : n.split(' ');
}
