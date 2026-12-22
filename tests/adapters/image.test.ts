import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { imageFromBackground, imageFromImg } from '../../src/adapters/image';

const el = (html: string): Element => new JSDOM(`<body>${html}</body>`).window.document.body.firstElementChild!;
const PAGE = 'https://shop.pl/x';

describe('imageFromImg', () => {
  it('resolves src against the page', () => {
    expect(imageFromImg(el('<img src="/a.jpg">'), PAGE)).toBe('https://shop.pl/a.jpg');
  });
  it('falls back to data-src when src is a data: placeholder', () => {
    expect(imageFromImg(el('<img src="data:image/svg+xml;base64,AAAA" data-src="/b.jpg">'), PAGE)).toBe(
      'https://shop.pl/b.jpg',
    );
  });
  it('prefers data-src over a placeholder src that lazy loading has not replaced yet (Telesalon)', () => {
    const img = el('<img src="/gfx/standards/loader.gif?r=1" class="b-lazy" data-src="/hpeciai/x/pol_il_lcd-17823.webp">');
    expect(imageFromImg(img, PAGE)).toBe('https://shop.pl/hpeciai/x/pol_il_lcd-17823.webp');
  });
  it('takes data-src-original over the loader.gif in src (Techpolis)', () => {
    const doc = new JSDOM(
      '<head><base href="https://www.techpolis.pl"></head><body><img data-src-original="images/p/7/0/4/mini/100px_70410.jpg" src="images/loader.gif" class="Zdjecie Reload"></body>',
      { url: 'https://www.techpolis.pl/szukaj.html/szukaj=lcd/fraza=nie/opis=nie' },
    ).window.document;
    expect(imageFromImg(doc.querySelector('img'), 'https://www.techpolis.pl/szukaj.html/szukaj=lcd/fraza=nie/opis=nie')).toBe(
      'https://www.techpolis.pl/images/p/7/0/4/mini/100px_70410.jpg',
    );
  });
  it('keeps src when there is no data-src', () => {
    expect(imageFromImg(el('<img src="/hpeciai/y/pol_il_lcd.jpg">'), PAGE)).toBe('https://shop.pl/hpeciai/y/pol_il_lcd.jpg');
  });
  it('prefers the smallest srcset candidate of at least 128w over src', () => {
    const img = el('<img src="/i?w=3840" srcset="/i?w=64 64w, /i?w=128 128w, /i?w=256 256w">');
    expect(imageFromImg(img, PAGE)).toBe('https://shop.pl/i?w=128');
  });
  it('takes the largest srcset candidate when all are below 128w', () => {
    const img = el('<img src="/i?w=3840" srcset="/i?w=32 32w, /i?w=64 64w">');
    expect(imageFromImg(img, PAGE)).toBe('https://shop.pl/i?w=64');
  });
  it('takes a single srcset address that has no width', () => {
    expect(imageFromImg(el('<source srcset="/p.webp">'), PAGE)).toBe('https://shop.pl/p.webp');
  });
  it('rejects placeholder pictures', () => {
    expect(imageFromImg(el('<img src="https://gsmok.pl/images/brak-zdjecia.png">'), PAGE)).toBeUndefined();
  });
  it('rejects non-http(s) and empty values', () => {
    expect(imageFromImg(el('<img src="javascript:alert(1)">'), PAGE)).toBeUndefined();
    expect(imageFromImg(el('<img src="">'), PAGE)).toBeUndefined();
  });
  it('returns undefined for null', () => {
    expect(imageFromImg(null, PAGE)).toBeUndefined();
  });
  it('resolves against the page <base>, as the browser does (Telehurt)', () => {
    const page = 'https://telehurt.pl/szukaj.html/szukaj=lcd/fraza=nie/opis=nie';
    const doc = new JSDOM('<head><base href="https://telehurt.pl"></head><body><img src="images/mini/250px_1.webp"></body>', { url: page })
      .window.document;
    expect(imageFromImg(doc.querySelector('img'), page)).toBe('https://telehurt.pl/images/mini/250px_1.webp');
  });
  it('resolves a relative <base> against the page', () => {
    const doc = new JSDOM('<head><base href="/sklep/"></head><body><img src="a.jpg"></body>').window.document;
    expect(imageFromImg(doc.querySelector('img'), 'https://shop.pl/x/y')).toBe('https://shop.pl/sklep/a.jpg');
  });
});

describe('imageFromBackground', () => {
  it('reads url() from the style attribute', () => {
    const a = el('<a style=\'background-image: url("https://images.mobileparts.shop/p.jpg?x=1");\'></a>');
    expect(imageFromBackground(a, PAGE)).toBe('https://images.mobileparts.shop/p.jpg?x=1');
  });
  it('returns undefined without a background or element', () => {
    expect(imageFromBackground(el('<a></a>'), PAGE)).toBeUndefined();
    expect(imageFromBackground(null, PAGE)).toBeUndefined();
  });
});
