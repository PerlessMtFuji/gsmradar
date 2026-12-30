// Saved pages of stores go to the repository, so the values that stand for a visit or a login are taken out of them.

/** Part of a name that says its value is one of those. */
const NAME = String.raw`[\w$-]*(?:token|csrf|form_key|phpsessid|jsessionid|sess(?:ion)?_?id)[\w$-]*`;
/** A quote as written in a page: plain, inside a string of a script, or as an entity. */
const QUOTE = String.raw`(?:\\*["']|&quot;|&#0?3[49];)`;
/** The call of a function in a script is no value. */
const VALUE = String.raw`[\w+/=-]{16,}(?![\w+/=(-])`;

const PATTERNS = [
  // token=..., "token":"...", data-token="...", token%3D...
  new RegExp(String.raw`(${NAME}${QUOTE}?(?:\s*[:=]\s*|%3D)${QUOTE}?)(${VALUE})`, 'gi'),
  // name="token" value="..."
  new RegExp(String.raw`(\bname=${QUOTE}${NAME}${QUOTE}[^<>]{0,300}?\b(?:value|content)=${QUOTE})(${VALUE})`, 'gi'),
  // value="..." name="token"
  new RegExp(String.raw`(\b(?:value|content)=${QUOTE})(${VALUE})(?=${QUOTE}[^<>]{0,300}?\bname=${QUOTE}${NAME}${QUOTE})`, 'gi'),
];
const JWT = /\bey[A-Z][\w-]{8,}\.ey[A-Z][\w-]{8,}\.[\w-]{5,}/g;

/** Letters and digits together: a plain word is a name in a script, a plain number an amount or a code. */
const made = (value: string): boolean => /\d/.test(value) && /[a-z]/i.test(value);

/** The page with zeros in place of tokens and session ids, each as long as it was; nothing else changes. */
export function maskTokens(html: string): string {
  let out = html.replace(JWT, (jwt) => jwt.replace(/[^.]/g, '0'));
  for (const pattern of PATTERNS) {
    out = out.replace(pattern, (whole: string, before: string, value: string) => (made(value) ? before + '0'.repeat(value.length) : whole));
  }
  return out;
}
