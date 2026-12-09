import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { absoluteSelector, groupSelector, isStableClass, relativeSelector } from '../../src/core/selectors';

const doc = (html: string): Document => new JSDOM(`<!doctype html><body>${html}</body>`).window.document;

describe('isStableClass', () => {
  it('accepts meaningful class names', () => {
    for (const c of ['product-title', 'mini-price', 'netto', 'ais-Hits-item']) expect(isStableClass(c), c).toBe(true);
  });
  it('rejects generated and utility class names', () => {
    for (const c of ['css-1x2y3z', 'sc-bdVaJa', 'md:flex', 'w-[120px]', 'p-2', 'w-1/2', 'jsx-3140218']) {
      expect(isStableClass(c), c).toBe(false);
    }
  });
  it('rejects the classes the wizard stamps on the page', () => {
    expect(isStableClass('wc-picked')).toBe(false);
    expect(isStableClass('data-wc-card')).toBe(false);
  });
});

describe('relativeSelector', () => {
  it('returns an empty string for the root itself', () => {
    const d = doc('<div id="r"><p>x</p></div>');
    const r = d.getElementById('r')!;
    expect(relativeSelector(r, r)).toBe('');
  });

  it('uses just the class when it is unambiguous inside the root', () => {
    const d = doc('<div id="r"><h3 class="product-title">A</h3><span class="mini-price">1</span></div>');
    const r = d.getElementById('r')!;
    expect(relativeSelector(r.querySelector('h3')!, r)).toBe('.product-title');
  });

  it('adds the tag when the class alone is ambiguous', () => {
    const d = doc('<div id="r"><span class="v">1</span><b class="v">2</b></div>');
    const r = d.getElementById('r')!;
    const el = r.querySelector('b')!;
    const sel = relativeSelector(el, r);
    expect(sel).toBe('b.v');
    expect(r.querySelector(sel)).toBe(el);
  });

  it('skips generated classes and wizard stamps', () => {
    const d = doc('<div id="r"><span class="css-1x2y3z wc-picked data-wc-x netto" data-wc-pick="1">1</span></div>');
    const r = d.getElementById('r')!;
    expect(relativeSelector(r.querySelector('span')!, r)).toBe('.netto');
  });

  it('falls back to a tag path with nth-of-type only where needed', () => {
    const d = doc('<div id="r"><div><i>a</i><b>b</b></div><div><i>c</i><b>d</b></div></div>');
    const r = d.getElementById('r')!;
    const el = Array.from(r.querySelectorAll('b'))[1]!;
    const sel = relativeSelector(el, r);
    expect(sel).toContain('nth-of-type');
    expect(sel).not.toMatch(/b:nth-of-type/);
    expect(r.querySelector(sel)).toBe(el);
  });

  it('does not use nth-of-type when tags are enough', () => {
    const d = doc('<div id="r"><section><p><em>x</em></p></section><aside>y</aside></div>');
    const r = d.getElementById('r')!;
    const sel = relativeSelector(r.querySelector('em')!, r);
    expect(sel).not.toContain('nth');
    expect(r.querySelector(sel)).toBe(r.querySelector('em'));
  });

  it('uses an id only when it does not look generated', () => {
    const d = doc('<div id="r"><span id="price">1</span><span id="el-12345">2</span><span id="a:b">3</span></div>');
    const r = d.getElementById('r')!;
    expect(relativeSelector(r.querySelector('#price')!, r)).toBe('#price');
    const spans = Array.from(r.querySelectorAll('span')).slice(1);
    for (const s of spans) {
      const sel = relativeSelector(s, r);
      expect(sel).not.toContain('#');
      expect(r.querySelector(sel)).toBe(s);
    }
  });

  it('escapes unusual characters in class names', () => {
    const d = doc('<div id="r"><span class="a.b">1</span><span class="c">2</span></div>');
    const r = d.getElementById('r')!;
    const el = r.querySelector('span')!;
    const sel = relativeSelector(el, r);
    expect(sel).toBe('.a\\.b');
    expect(r.querySelector(sel)).toBe(el);
  });

  it('escapes digit-leading class names', () => {
    const d = doc('<div id="r"><span class="9x">1</span><span class="c">2</span></div>');
    const r = d.getElementById('r')!;
    const el = r.querySelector('span')!;
    const sel = relativeSelector(el, r);
    expect(sel).toBe('.\\39 x');
    expect(r.querySelector(sel)).toBe(el);
  });

  it('always resolves back to the element', () => {
    const d = doc(
      '<ul id="r">' +
        [1, 2, 3].map((n) => `<li><a href="#"><span>${n}</span><span class="css-1ab2c3">${n}</span></a></li>`).join('') +
        '</ul>',
    );
    const r = d.getElementById('r')!;
    for (const el of Array.from(r.querySelectorAll('*'))) {
      expect(r.querySelector(relativeSelector(el, r))).toBe(el);
    }
  });
});

describe('groupSelector', () => {
  it('hits only the listed items, not look-alikes elsewhere', () => {
    const d = doc(
      '<ul id="list">' +
        [1, 2, 3, 4, 5].map((n) => `<li class="item">${n}</li>`).join('') +
        '</ul><footer><ul><li class="item">f</li></ul></footer>',
    );
    const els = Array.from(d.querySelectorAll('#list li'));
    const sel = groupSelector(els)!;
    expect(sel).not.toBeNull();
    expect(Array.from(d.querySelectorAll(sel))).toEqual(els);
  });

  it('works for a single element and for classless siblings', () => {
    const d = doc('<ul id="list"><li>1</li><li>2</li></ul><ol><li>x</li></ol>');
    const els = Array.from(d.querySelectorAll('#list li'));
    const sel = groupSelector(els)!;
    expect(Array.from(d.querySelectorAll(sel))).toEqual(els);
  });

  it('returns null for different tags or an empty list', () => {
    const d = doc('<p class="a">1</p><div class="a">2</div>');
    expect(groupSelector(Array.from(d.querySelectorAll('.a')))).toBeNull();
    expect(groupSelector([])).toBeNull();
  });

  it('returns null when no selector can separate the group', () => {
    const d = doc('<div><p>1</p></div><div><p>2</p></div><div><p>3</p></div>');
    const ps = Array.from(d.querySelectorAll('p'));
    expect(groupSelector([ps[0]!, ps[2]!])).toBeNull();
  });
});

describe('absoluteSelector', () => {
  it('matches exactly one element, the given one', () => {
    const d = doc('<main><div class="x"><p>a</p><p>b</p></div><div class="x"><p>c</p></div></main>');
    for (const el of Array.from(d.querySelectorAll('p'))) {
      const sel = absoluteSelector(el);
      const found = d.querySelectorAll(sel);
      expect(found.length).toBe(1);
      expect(found[0]).toBe(el);
    }
  });

  it('anchors positional paths on real elements, never on :scope', () => {
    const d = doc('<div><span>a</span><span>b</span></div><div><span>c</span></div>');
    for (const el of Array.from(d.querySelectorAll('span'))) {
      const sel = absoluteSelector(el);
      expect(sel).not.toContain(':scope');
      const found = d.querySelectorAll(sel);
      expect(found.length).toBe(1);
      expect(found[0]).toBe(el);
    }
  });
});
