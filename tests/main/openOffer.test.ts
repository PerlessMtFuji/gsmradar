import { describe, expect, it, vi } from 'vitest';
import { openOffer } from '../../src/main/openOffer';

const HOME = 'https://sklep.pl/';

function open(url: string, inBrowser: boolean) {
  const browser = vi.fn<(url: string) => void>();
  const window = vi.fn<(url: string) => void>();
  openOffer(HOME, url, inBrowser, { browser, window });
  return { browser: browser.mock.calls.flat(), window: window.mock.calls.flat() };
}

describe('openOffer', () => {
  it("opens the store's own offer over https where the user wants it", () => {
    for (const url of ['https://sklep.pl/p/1', 'http://sklep.pl/p/1', 'https://jan:haslo@sklep.pl/p/1']) {
      expect(open(url, true)).toEqual({ browser: ['https://sklep.pl/p/1'], window: [] });
      expect(open(url, false)).toEqual({ browser: [], window: ['https://sklep.pl/p/1'] });
    }
  });

  it('keeps the session out of the browser, and in the window of the store', () => {
    const url = 'https://sklep.pl/p/1?sid=TEST&token=TEST&kolor=2#access_token=TEST';
    expect(open(url, true)).toEqual({ browser: ['https://sklep.pl/p/1?kolor=2'], window: [] });
    expect(open(url, false)).toEqual({ browser: [], window: [url] });
    const inPath = 'https://sklep.pl/p/1;jsessionid=TEST';
    expect(open(inPath, true)).toEqual({ browser: [], window: [inPath] });
    const variant = 'https://sklep.pl/p/1?code=A#/1-kolor';
    expect(open(variant, true)).toEqual({ browser: [variant], window: [] });
  });

  it.each([
    'https://obcy.example/p/1',
    'http://obcy.example/p/1',
    'http://sklep.pl:8080/p/1',
    'javascript:alert(1)',
    'file:///C:/Windows/System32/calc.exe',
    'https://sklep.pl.obcy.example/p/1',
    'https://esklep.pl/p/1',
    'https://skłep.pl/p/1',
    'https://sklep.pl@obcy.example/p/1',
    'nie adres',
    '',
  ])('opens nothing for %j', (url) => {
    for (const inBrowser of [true, false]) expect(open(url, inBrowser)).toEqual({ browser: [], window: [] });
  });
});
