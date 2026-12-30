// What a page of a store is built of, without what it says: enough to repair the reading of a store. Only what is listed
// here gets into a report. Names made of letters stay as they are, also one a store made of the user's own (`jan-kowalski`):
// nothing tells it from any other name. That is why the user looks at the report before it is saved.
import { localTime } from './diagnostics';
import { isStableClass } from './selectors';
import { tokenLike } from './storeUrl';

export interface PageElement {
  tag: string;
  id?: string;
  classes?: string[];
  type?: string;
  itemprop?: string;
  /** Which of `LINKS` it has; what they hold is left out. */
  attributes?: string[];
  /** Its own text, masked. */
  text?: string;
  children?: PageElement[];
}
export interface PageReport {
  version: 1;
  storeId: string;
  host: string;
  time: string;
  /** How many elements `tree` has. */
  elements: number;
  /** The page has more elements or levels than a report. */
  cut?: true;
  tree: PageElement;
}

const MAX_ELEMENTS = 5000;
const MAX_DEPTH = 40;
/** Their content is code, or a part of the page not shown. */
const BARE = new Set(['script', 'style', 'template']);
const LINKS = ['href', 'src', 'role'];
/** Words that say how to read a price or a stock, and nothing about the user. */
const SHOWN = new Set('netto brutto vat zł pln eur usd gbp szt brak dostępny niedostępny'.split(' '));
const NAME = /^[\p{L}\d_-]{1,60}$/u;
/** A tag, a type or an `itemprop`: plain words. */
const WORDS = /^[a-z][a-z\d]*(?:[ \/+._-][a-z\d]+)*$/i;

/** `s` with every letter as `x` and every digit as `0`, in one line of at most 60 characters. */
export function maskText(s: string): string {
  return s
    .normalize('NFC')
    .replace(/\p{Cf}/gu, '')
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim()
    .replace(/[\p{Alphabetic}\p{M}]+/gu, (word) => (SHOWN.has(word.toLowerCase()) ? word : 'x'.repeat([...word].length)))
    .replace(/\p{N}/gu, '0')
    .replace(/^(.{60}).*$/su, '$1');
}

/** A name with three digits or more may hold the number of a client, a phone or a company; `col-12` tells nothing. */
const hideNumber = (s: string): string => (s.replace(/\D/g, '').length >= 3 ? s.replace(/\d/g, '0') : s);
const words = (s: string | null): string | undefined => (s !== null && s.length <= 60 && WORDS.test(s) && !tokenLike(s) ? hideNumber(s) : undefined);
const stableName = (s: string): boolean => NAME.test(s) && isStableClass(s) && !tokenLike(s);

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/** The report without the names a store gave its elements: less help with a repair, but nothing of the user can be in it. */
export function withoutNames(report: PageReport): PageReport {
  const bare = ({ id: _id, classes: _classes, children, ...rest }: PageElement): PageElement =>
    ({ ...rest, ...(children ? { children: children.map(bare) } : {}) });
  return { ...report, tree: bare(report.tree) };
}

export function pageReport(doc: Document, o: { storeId: string; url: string; now: Date }): PageReport {
  let elements = 0;
  let cut = false;

  const describe = (el: Element, depth: number): PageElement => {
    elements += 1;
    const out: PageElement = { tag: words(el.localName) ?? 'element' };
    if (BARE.has(out.tag)) return out;
    // Attributes, not properties: a field called `id` takes the place of its form's `id`.
    const id = el.getAttribute('id') ?? '';
    if (stableName(id)) out.id = hideNumber(id);
    const classes = (el.getAttribute('class') ?? '').split(/\s+/).filter(stableName).map(hideNumber);
    if (classes.length > 0) out.classes = classes;
    const type = words(el.getAttribute('type'));
    if (type !== undefined) out.type = type;
    const itemprop = words(el.getAttribute('itemprop'));
    if (itemprop !== undefined) out.itemprop = itemprop;
    const attributes = LINKS.filter((name) => el.hasAttribute(name));
    if (attributes.length > 0) out.attributes = attributes;

    let text = '';
    const children: PageElement[] = [];
    for (let node = el.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === 3) text += ` ${node.nodeValue ?? ''}`;
      if (node.nodeType !== 1) continue;
      if (elements < MAX_ELEMENTS && depth < MAX_DEPTH) children.push(describe(node as Element, depth + 1));
      else cut = true;
    }
    text = maskText(text);
    if (text !== '') out.text = text;
    if (children.length > 0) out.children = children;
    return out;
  };

  const tree = describe(doc.documentElement, 1);
  return { version: 1, storeId: o.storeId, host: hostOf(o.url), time: localTime(o.now), elements, ...(cut ? { cut } : {}), tree };
}
