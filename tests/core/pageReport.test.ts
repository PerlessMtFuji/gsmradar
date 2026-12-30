import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { maskText, pageReport, type PageElement, withoutNames } from '../../src/core/pageReport';

const parse = (html: string): Document => new JSDOM(html, { url: 'https://sklep.pl/' }).window.document;
const now = new Date(2026, 11, 29, 9, 5, 7);
const reportOf = (html: string, url = 'https://sklep.pl/szukaj?q=lcd') => pageReport(parse(html), { storeId: 'u-sklep-pl', url, now });
const bodyOf = (html: string): PageElement[] => reportOf(`<body>${html}`).tree.children?.find((e) => e.tag === 'body')?.children ?? [];

describe('maskText', () => {
  it('hides letters and digits and keeps the words that make a price or a stock readable', () => {
    expect(maskText('1 234,50 zł netto')).toBe('0 000,00 zł netto');
    expect(maskText('Jan Żółć, ul. Długa 5/7')).toBe('xxx xxxx, xx. xxxxx 0/0');
    expect(maskText('129zł BRUTTO (VAT 23%) 12 szt. €5 $6 £7 pln eur usd gbp')).toBe('000zł BRUTTO (VAT 00%) 00 szt. €0 $0 £0 pln eur usd gbp');
    expect(maskText('Dostępny, niedostępny, brak')).toBe('Dostępny, niedostępny, brak');
  });
  it('keeps no word that is only a part of a longer one', () => {
    expect(maskText('braknet vatowski złoto')).toBe('xxxxxxx xxxxxxxx xxxxx');
  });
  it('hides letters and digits of any script, accents written apart too', () => {
    expect(maskText('Привет 日本 ٣٤ Ⓐ e\u0301 ½')).toBe('xxxxxx xx 00 x x 0');
  });
  it('is one line of at most 60 characters', () => {
    expect(maskText('  a\n\t b\u00a0c ')).toBe('x x x');
    expect(maskText('a1'.repeat(100))).toBe('x0'.repeat(30));
    expect(maskText('\u{1f600}'.repeat(100))).toBe('\u{1f600}'.repeat(60));
  });
});

describe('pageReport', () => {
  const MARKER = '9f8e7d6c5b4a39281706';

  it('holds nothing of what the page says, wherever it stands', () => {
    const html = `<!doctype html><!-- ${MARKER} --><html lang="${MARKER}"><head><title>${MARKER}</title><meta name="csrf" content="${MARKER}">
      <script id="s" class="k">window.token = '${MARKER}'</script><style>.x { content: '${MARKER}' }</style></head>
      <body id="${MARKER}" class="${MARKER} a-${MARKER} strona">
      <a href="/konto?sid=${MARKER}" title="${MARKER}" role="${MARKER}">Klient ${MARKER}</a><img src="/${MARKER}.png" alt="${MARKER}">
      <form action="/${MARKER}"><input type="hidden" name="${MARKER}" value="${MARKER}"><input type="${MARKER}"><textarea>${MARKER}</textarea></form>
      <p data-user="${MARKER}" itemprop="${MARKER}" ${'data-' + MARKER}="1">x</p><x-${MARKER}></x-${MARKER}>
      <template><b>${MARKER}</b></template><noscript>${MARKER}</noscript><iframe srcdoc="${MARKER}">${MARKER}</iframe>
      <svg><style>${MARKER}</style><text>${MARKER}</text></svg></body></html>`;
    const text = JSON.stringify(reportOf(html, `https://sklep.pl/${MARKER}?q=${MARKER}#${MARKER}`));
    expect(text).not.toContain(MARKER);
    expect(text).not.toContain('Klient');
    expect(text).not.toMatch(/https?:/);
  });

  it('says which store, host and time it is from', () => {
    expect(reportOf('<p>x</p>', 'https://jan:haslo@b2b.sklep.pl:8443/konto')).toMatchObject({
      version: 1, storeId: 'u-sklep-pl', host: 'b2b.sklep.pl:8443', time: '2026-12-29 09:05:07', elements: 4,
    });
    expect(reportOf('', 'nie adres').host).toBe('');
  });

  it('describes an element by its tag, stable names, type, the names of its links and masked text', () => {
    expect(
      bodyOf(`<div id="lista" class="produkt css-1x2y p-2 is-active klient-123456 jan@sklep.pl"><a role="button" href="/p/1">LCD <b>13</b> czarny</a>
        <input type="search" value="lcd"><span itemprop="name brand">Ekran</span><source type="image/webp" src="/a.webp"></div>`),
    ).toEqual([
      {
        tag: 'div', id: 'lista', classes: ['produkt', 'is-active'],
        children: [
          { tag: 'a', attributes: ['href', 'role'], text: 'xxx xxxxxx', children: [{ tag: 'b', text: '00' }] },
          { tag: 'input', type: 'search' },
          { tag: 'span', itemprop: 'name brand', text: 'xxxxx' },
          { tag: 'source', type: 'image/webp', attributes: ['src'] },
        ],
      },
    ]);
  });

  it('can do without the names: only what a page is built of stays', () => {
    const report = reportOf('<div id="jan-kowalski" class="produkt"><p class="cena" itemprop="price">1 zł</p></div>');
    const bare = withoutNames(report);
    expect(JSON.stringify(bare)).not.toMatch(/jan-kowalski|produkt|cena|"id"|"classes"/);
    expect(bare).toMatchObject({ storeId: 'u-sklep-pl', host: 'sklep.pl', elements: report.elements });
    expect(bare.tree.children?.[1]?.children).toEqual([{ tag: 'div', children: [{ tag: 'p', itemprop: 'price', text: '0 zł' }] }]);
    // The report itself is as it was: the user may still choose to save it whole.
    expect(JSON.stringify(report)).toContain('jan-kowalski');
  });

  it('hides the digits of a name with three or more of them', () => {
    expect(
      bodyOf(`<p id="klient-600-700-800" class="nip-525-000-12-34 col-12 kol-3-4-5 ul-lipowa-12"></p><input type="nr-1-2-3"><i itemprop="tel 600 700 800"></i>`),
    ).toEqual([
      { tag: 'p', id: 'klient-000-000-000', classes: ['nip-000-000-00-00', 'col-12', 'kol-0-0-0', 'ul-lipowa-12'] },
      { tag: 'input', type: 'nr-0-0-0' },
      { tag: 'i', itemprop: 'tel 000 000 000' },
    ]);
  });

  it('gives only the tag of scripts, styles and templates', () => {
    expect(bodyOf('<script id="a" type="module" src="/a.js">x</script><style class="b">y</style><template id="c"><i>z</i></template>')).toEqual([
      { tag: 'script' }, { tag: 'style' }, { tag: 'template' },
    ]);
  });

  it('reads a form whose fields are called like the properties of an element', () => {
    expect(bodyOf('<form id="f" class="szukaj"><input name="id"><input name="children"><input name="childNodes"><input name="tagName"></form>')).toEqual([
      { tag: 'form', id: 'f', classes: ['szukaj'], children: [{ tag: 'input' }, { tag: 'input' }, { tag: 'input' }, { tag: 'input' }] },
    ]);
  });

  it('stops at 5000 elements and 40 levels, and says so', () => {
    const count = (e: PageElement): number => 1 + (e.children ?? []).reduce((sum, c) => sum + count(c), 0);
    const depth = (e: PageElement): number => 1 + Math.max(0, ...(e.children ?? []).map(depth));

    const wide = reportOf('<i></i>'.repeat(6000));
    expect([wide.elements, count(wide.tree), wide.cut]).toEqual([5000, 5000, true]);
    const deep = reportOf('<div>'.repeat(100));
    expect([depth(deep.tree), deep.elements, deep.cut]).toEqual([40, count(deep.tree), true]);
    expect(reportOf('<p>x</p>')).not.toHaveProperty('cut');
  });
});
