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
