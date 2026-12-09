// Robust CSS selector builder used by the store-teaching wizard. Pure DOM code: no classes that look
// generated, ids only when they look hand-written, positional (:nth-of-type) only as a last resort.

const STAMP = /^(data-)?wc-/;

/** CSS.escape is missing in Node/jsdom, so this follows the CSSOM serialization algorithm. */
function cssEscape(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value.charAt(i);
    const code = value.charCodeAt(i);
    if (code === 0) out += '�';
    else if ((code >= 1 && code <= 0x1f) || code === 0x7f) out += '\\' + code.toString(16) + ' ';
    else if (i === 0 && code >= 48 && code <= 57) out += '\\' + code.toString(16) + ' ';
    else if (i === 1 && code >= 48 && code <= 57 && value.charAt(0) === '-') out += '\\' + code.toString(16) + ' ';
    else if (i === 0 && ch === '-' && value.length === 1) out += '\\' + ch;
    else if (code >= 0x80 || ch === '-' || ch === '_' || /[0-9A-Za-z]/.test(ch)) out += ch;
    else out += '\\' + ch;
  }
  return out;
}

export function isStableClass(name: string): boolean {
  if (!name || STAMP.test(name)) return false;
  if (/[:[\]/]/.test(name)) return false; // utility classes: md:flex, w-[120px], w-1/2
  if (/^(css|sc|jsx|svelte|emotion|styled)[-_]/i.test(name)) return false; // CSS-in-JS prefixes
  if (/^_/.test(name)) return false;
  if (/^[a-z]{1,2}-\d/i.test(name)) return false; // p-2, mt-4
  if (/\d{4,}/.test(name)) return false; // long digit runs
  if (!name.includes('-') && name.length >= 6 && /\d/.test(name) && /[a-z]/i.test(name)) return false; // a1b2c3d4
  return true;
}

function stableId(el: Element): string | null {
  const id = el.id;
  if (!id || /\d{4,}/.test(id) || id.includes(':') || STAMP.test(id)) return null;
  return id;
}

function stableClasses(el: Element): string[] {
  return Array.from(el.classList).filter(isStableClass);
}

const classPart = (cls: string[]): string => cls.map((c) => `.${cssEscape(c)}`).join('');
const tagOf = (el: Element): string => el.tagName.toLowerCase();

function sameTagSiblings(el: Element): Element[] {
  return Array.from(el.parentElement?.children ?? []).filter((s) => s.tagName === el.tagName);
}

function nth(el: Element): string {
  return `:nth-of-type(${sameTagSiblings(el).indexOf(el) + 1})`;
}

/** Tag-based segment of an ancestor/leaf: id, else tag + stable classes. */
function segment(el: Element, withNth: boolean): string {
  const id = stableId(el);
  if (id) return `#${cssEscape(id)}`;
  const cls = stableClasses(el);
  const base = tagOf(el) + classPart(cls);
  return withNth && cls.length === 0 && sameTagSiblings(el).length > 1 ? base + nth(el) : base;
}

function uniqueIn(root: ParentNode, sel: string, el: Element): boolean {
  try {
    const found = root.querySelectorAll(sel);
    return found.length === 1 && found[0] === el;
  } catch {
    return false;
  }
}

/** Selektor `el` względem `root` (potomka albo samego `root` → ''). */
export function relativeSelector(el: Element, root: Element): string {
  if (el === root) return '';
  const id = stableId(el);
  const cls = stableClasses(el);
  const leafOnly = [id ? `#${cssEscape(id)}` : '', cls.length ? classPart(cls) : '', segment(el, false)].filter(Boolean);
  for (const c of leafOnly) if (uniqueIn(root, c, el)) return c;

  // Climb the ancestors, preferring distinguishing segments, without positions first.
  for (const withNth of [false, true]) {
    const segs = [segment(el, withNth)];
    let cur = el.parentElement;
    while (cur && cur !== root) {
      segs.unshift(segment(cur, withNth));
      const sel = segs.join(' > ');
      if (uniqueIn(root, sel, el)) return sel;
      cur = cur.parentElement;
    }
    // Segments reach the root's child: anchor to the root so nothing deeper can match.
    const anchored = `:scope > ${segs.join(' > ')}`;
    if (uniqueIn(root, anchored, el)) return anchored;
  }
  // Last resort: full positional path (position on every level that has same-tag siblings).
  const path: string[] = [];
  for (let cur: Element | null = el; cur && cur !== root; cur = cur.parentElement) {
    path.unshift(tagOf(cur) + (sameTagSiblings(cur).length > 1 ? nth(cur) : ''));
  }
  return `:scope > ${path.join(' > ')}`;
}

/** Selektor od dokumentu, trafiający dokładnie w `el`. */
export function absoluteSelector(el: Element): string {
  const root = el.ownerDocument.documentElement;
  if (el === root) return 'html';
  const sel = relativeSelector(el, root);
  // Positional fallbacks are anchored with :scope; at document level anchor on the real <html> instead.
  const doc = el.ownerDocument;
  const anchored = sel.startsWith(':scope > ') ? `html > ${sel.slice(':scope > '.length)}` : sel;
  return uniqueIn(doc, anchored, el) ? anchored : sel;
}

/** Jeden selektor trafiający we wszystkie `els` i w nic poza nimi w dokumencie; null, gdy się nie da. */
export function groupSelector(els: Element[]): string | null {
  const first = els[0];
  if (!first) return null;
  if (els.some((e) => e.tagName !== first.tagName || e.ownerDocument !== first.ownerDocument)) return null;
  const doc = first.ownerDocument;
  const wanted = new Set(els);
  const exact = (sel: string): boolean => {
    try {
      const found = doc.querySelectorAll(sel);
      return found.length === wanted.size && Array.from(found).every((f) => wanted.has(f));
    } catch {
      return false;
    }
  };

  const common = stableClasses(first).filter((c) => els.every((e) => e.classList.contains(c)));
  const leaves = [tagOf(first) + classPart(common), tagOf(first)].filter((v, i, a) => a.indexOf(v) === i);
  for (const l of leaves) if (exact(l)) return l;

  // Common ancestors of all elements, nearest first; try each with an identifying segment.
  const ancestors: Element[] = [];
  for (let cur = first.parentElement; cur; cur = cur.parentElement) {
    if (els.every((e) => cur!.contains(e))) ancestors.push(cur);
  }
  for (const a of ancestors) {
    const seg = segment(a, false);
    for (const l of leaves) {
      for (const sel of [`${seg} > ${l}`, `${seg} ${l}`]) if (exact(sel)) return sel;
    }
  }
  return null;
}
