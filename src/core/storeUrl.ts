// Which addresses of a store may be saved, and in what form. stores.json is a plain text file, so an address goes
// there without anything that identifies a login or a session. Whatever these rules do not know is not saved.
import { MAX_RECIPE_TEXT } from '../shared/recipe';
import { isStoreUrl } from './diagnostics';

/** Parameters that choose what a page shows. */
const FUNCTIONAL = new Set(
  (
    'controller orderby orderway order sort dir post_type min_price max_price f a k route dispatch option view task page limit cat category ' +
    'category_id lang language indesc fraza opis match subcats type mode action mod module id_category id_lang submit submit_search ' +
    'per_page page_size items_per_page limitstart dgwt_wcas d szukajopis szukaj_opis in_desc'
  ).split(' '),
);
/** Parameters of tracking, sessions, login and return addresses: the page works without them. */
const DROPPED =
  /^(?:utm_.*|gclid|fbclid|msclkid|sid|sessid|session|session_id|phpsessid|jsessionid|token|_token|access_token|id_token|csrf.*|code|state|nonce|ticket|auth.*|sig|signature|key|hash|return.*|redirect.*|back|next|ref|referer)$/s;
/** Functional, but it holds a phrase in some stores: a page address does without it. */
const PHRASE_PARAM = 'fraza';
const PLAIN_VALUE = /^[\p{L}\d ._,:\/+-]{0,40}$/u;
/** Name of the parameter that holds the phrase; shops call it anything, e.g. `tx_solr[q]`. */
const PHRASE_NAME = /^[\p{L}\d _.,:$[\]-]{1,60}$/u;
const PHRASE = '{query}';
/** The longest address that is looked into at all: a page may make up one that would take long to read. */
export const MAX_ADDRESS = 8_000;

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;
/** A JWT is base64 of `{"...`, so it starts with `ey` and a capital letter. */
const JWT_START = /(?:^|[^A-Za-z0-9])ey[A-Z]/;

/** Whether a text holds something that looks like an identifier made for one user or one visit. */
export function tokenLike(s: string): boolean {
  return (
    /\d{6}/.test(s) ||
    UUID.test(s) ||
    JWT_START.test(s) ||
    (s.match(/[A-Za-z0-9]{16,}/g) ?? []).some((run) => /\d/.test(run) && /[A-Za-z]/.test(run))
  );
}

/** The https start page of the site an address belongs to; null when it is not a web address. */
export function siteRoot(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? `https://${u.host}/` : null;
  } catch {
    return null;
  }
}

/** The store page at `url` over https, without a user name and password; null for anything but a page of the store. */
export function secureStoreUrl(homeUrl: string, url: string): string | null {
  if (!isStoreUrl(homeUrl, url)) return null;
  const u = new URL(url);
  if (u.protocol === 'http:') {
    // An http port says nothing about where the store answers over https.
    if (u.port !== '') return null;
    u.protocol = 'https:';
  }
  u.username = '';
  u.password = '';
  return u.href;
}

function decode(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}
/** As `decode`, for a query string, where `+` is a space. */
const decodeParam = (s: string): string | null => decode(s.replaceAll('+', ' '));

/** After a colon some of those names are also plain words: a column to sort by, or the author of a book. */
const harmlessPair = (name: string, value: string): boolean => /^(?:asc|desc)$/i.test(value) || /^authors?$/.test(name);

/** Whether a text gives a value to a session or tracking name, as `sid=...` or `sid:...`; the phrase may be such a value. */
function holdsSession(text: string): boolean {
  // Names and values at even places, what stands between them at odd ones.
  const parts = text.split(/([?&#,:=])/);
  for (let i = 1; i < parts.length; i += 2) {
    const [name, sign, value] = [parts[i - 1]!.trim().toLowerCase(), parts[i], parts[i + 1]!];
    if ((sign !== '=' && sign !== ':') || value === PHRASE || !DROPPED.test(name)) continue;
    // With nothing after the last colon there is no value; the phrase may have stood there.
    if (sign === ':' && ((value === '' && i + 2 === parts.length) || harmlessPair(name, value))) continue;
    return true;
  }
  return false;
}

const plainValue = (raw: string): boolean => {
  const value = decodeParam(raw);
  return value !== null && PLAIN_VALUE.test(value) && !tokenLike(value) && !holdsSession(value);
};

/** The name of a parameter in lower case; null when it cannot be decoded. */
const paramName = (raw: string): string | null => decodeParam(raw.split('=', 1)[0]!)?.toLowerCase() ?? null;

/** What to do with a parameter other than the phrase: keep it, leave it out, or not trust the address (`unknown`). */
function judgeParam(raw: string): 'keep' | 'drop' | 'unknown' {
  if (raw === '') return 'drop';
  const eq = raw.indexOf('=');
  const name = paramName(raw);
  if (name === null) return 'unknown';
  if (DROPPED.test(name)) return 'drop';
  return FUNCTIONAL.has(name) && plainValue(eq === -1 ? '' : raw.slice(eq + 1)) ? 'keep' : 'unknown';
}

/** Whether a path holds no login or session data: no `;` parameters, no e-mail address, no `sid=...` or `sid:...`, nothing token-like. */
function plainPath(path: string): boolean {
  return path.split('/').every((raw) => {
    const segment = decode(raw);
    // Still encoded after decoding once: nobody writes a shop path like that.
    // An `@` is an address of somebody's mail.
    return segment !== null && !/[;@]/.test(segment) && !/%[0-9a-f]{2}/i.test(segment) && !tokenLike(segment) && !holdsSession(segment);
  });
}

/** Whether the parameter with the phrase holds nothing but a name and the phrase, or plain words around it. */
function plainPhraseParam(raw: string): boolean {
  if (raw === PHRASE) return true;
  const eq = raw.indexOf('=');
  if (eq === -1) return false;
  const name = decodeParam(raw.slice(0, eq));
  if (name === null || !PHRASE_NAME.test(name) || tokenLike(name) || holdsSession(name)) return false;
  return raw.slice(eq + 1).split(PHRASE).every(plainValue);
}

/**
 * The address of a store page as it may be saved: over https, without the fragment and with known parameters only, never
 * `fraza`.
 * `homeUrl` when that page is not the store's, its path holds something like a token, or it is too long to save.
 */
export function cleanPageUrl(homeUrl: string, url: string): string {
  if (url.length > MAX_ADDRESS) return homeUrl;
  const secure = secureStoreUrl(homeUrl, url);
  if (secure === null) return homeUrl;
  const u = new URL(secure);
  if (!plainPath(u.pathname)) return homeUrl;
  const params = u.search.slice(1).split('&').filter((p) => judgeParam(p) === 'keep' && paramName(p) !== PHRASE_PARAM);
  const page = `${u.origin}${u.pathname}${params.length > 0 ? `?${params.join('&')}` : ''}`;
  return page.length <= MAX_RECIPE_TEXT ? page : homeUrl;
}

/**
 * The search address with one `{query}` as it may be saved: without the fragment and without tracking and session
 * parameters, the rest kept as written. null when anything in it is unknown or doubtful.
 */
export function cleanTemplate(homeUrl: string, template: string): string | null {
  if (template.length > MAX_ADDRESS || template.split(PHRASE).length !== 2) return null;
  const address = template.split('#', 1)[0]!;
  // Browsers read a backslash as a slash and skip line breaks: such an address may lead elsewhere than it says.
  if (/[\s\\\p{Cc}]/u.test(address)) return null;
  const parts = /^(https:\/\/([^/?]+)(\/[^?]*)?)(?:\?(.*))?$/i.exec(address);
  if (!parts) return null;
  const [, page = '', host = '', path = '', query = ''] = parts;
  if (/[@{]/.test(host) || secureStoreUrl(homeUrl, address.replace(PHRASE, 'x')) === null) return null;
  if (!plainPath(path)) return null;

  const kept: string[] = [];
  for (const param of query.split('&')) {
    const verdict = !param.includes(PHRASE) ? judgeParam(param) : plainPhraseParam(param) ? 'keep' : 'unknown';
    if (verdict === 'unknown') return null;
    if (verdict === 'keep') kept.push(param);
  }
  const clean = `${page}${kept.length > 0 ? `?${kept.join('&')}` : ''}`;
  // A phrase left in the fragment is gone by now.
  return clean.includes(PHRASE) && clean.length <= MAX_RECIPE_TEXT ? clean : null;
}

/** Names that hold a session or a login in the address of any page. Fewer than `DROPPED`: links have to keep working. */
const SESSION = /^(?:sid|sess(?:id|ion.*)?|phpsessid|jsessionid|(?:.*_)?token|csrf.*|xsrf.*|auth(?:[_-].*|token|key)?|ticket)$/s;
/** Besides those, what a store and a login service hand over to each other. */
const LOGIN = /^(?:code|state|nonce|login_hint|samlrequest|samlresponse|relaystate)$/;

/**
 * The web address as it may leave the program for the user's browser: without session data, the rest as written. Null when
 * its path holds such data, for without it the address leads nowhere. `login` is for the page of a login service.
 */
export function browserUrl(url: string, { login = false }: { login?: boolean } = {}): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const secret = (name: string): boolean => SESSION.test(name) || (login && LOGIN.test(name));
  /** Whether a value is given to such a name anywhere in the text, with one of `signs`. */
  const holds = (raw: string, signs: string): boolean => {
    const parts = (decodeParam(raw) ?? raw).split(/([/?&;#,:=])/);
    return parts.some((sign, i) => i % 2 === 1 && signs.includes(sign) && secret(parts[i - 1]!.trim().toLowerCase()));
  };
  if (holds(u.pathname, '=:')) return null;
  u.username = '';
  u.password = '';
  const params = u.search.slice(1).split('&');
  const kept = params.filter((p) => !secret(paramName(p) ?? '') && !holds(p, '='));
  if (kept.length < params.length) u.search = kept.join('&');
  if (holds(u.hash.slice(1), '=')) u.hash = '';
  return u.href;
}
