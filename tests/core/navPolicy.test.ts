import { describe, expect, it } from 'vitest';
import { decideNavigation, mayExplain, movedMessage, offerTarget } from '../../src/core/navPolicy';

const home = 'https://sklep.pl/';
const none = new Set<string>();
const sso = new Set(['https://accounts.example']);

describe('decideNavigation', () => {
  it.each(['https://sklep.pl/x', 'https://www.sklep.pl/', 'https://b2b.sklep.pl/'])('lets the store go to its own %s', (url) => {
    expect(decideNavigation(home, none, url)).toEqual({ go: 'allow' });
  });

  it('opens the store itself over https instead of http', () => {
    expect(decideNavigation(home, none, 'http://sklep.pl/x')).toEqual({ go: 'upgrade', url: 'https://sklep.pl/x' });
    expect(decideNavigation(home, none, 'http://b2b.sklep.pl/x?q=1')).toEqual({ go: 'upgrade', url: 'https://b2b.sklep.pl/x?q=1' });
  });

  it.each([
    ['https://sklep.pl.evil.example/', 'sklep.pl.evil.example'],
    ['https://esklep.pl/', 'esklep.pl'],
    ['https://accounts.example/', 'accounts.example'],
    ['https://sklep.pl@evil.example/', 'evil.example'],
    ['https://skłep.pl/', 'xn--skep-11a.pl'],
  ])('asks about %s, naming its real host', (url, host) => {
    expect(new URL(url).host).toBe(host);
    expect(decideNavigation(home, none, url)).toEqual({ go: 'ask', host });
  });

  it('lets the store go to an approved address, and to nothing else on that host', () => {
    expect(decideNavigation(home, sso, 'https://accounts.example/x')).toEqual({ go: 'allow' });
    expect(decideNavigation(home, sso, 'https://accounts.example:8443/')).toEqual({ go: 'ask', host: 'accounts.example:8443' });
    expect(decideNavigation(home, sso, 'https://x.accounts.example/')).toEqual({ go: 'ask', host: 'x.accounts.example' });
    expect(decideNavigation(home, sso, 'http://accounts.example/')).toEqual({ go: 'block' });
  });

  it.each([
    'http://accounts.example/',
    'file:///C:/x',
    'javascript:1',
    'data:text/html,x',
    'about:blank',
    'blob:https://sklep.pl/1',
    'nie adres',
    // Nothing says where a store on an odd http port answers over https.
    'http://sklep.pl:8080/',
  ])('blocks %s', (url) => {
    expect(decideNavigation(home, none, url)).toEqual({ go: 'block' });
  });
});

describe('offerTarget', () => {
  const shop = 'https://magboss.pl/';
  it("gives the store's own offer, always over https", () => {
    expect(offerTarget(shop, 'https://magboss.pl/product/1')).toBe('https://magboss.pl/product/1');
    expect(offerTarget(shop, 'http://magboss.pl/product/1')).toBe('https://magboss.pl/product/1');
  });
  it.each(['https://evil.example/x', 'javascript:alert(1)', 'file:///c:/x', 'ms-settings:privacy', 'not a url'])('gives nothing for %s', (url) => {
    expect(offerTarget(shop, url)).toBeNull();
  });
});

describe('mayExplain', () => {
  it.each([
    ['a store page', 'https://sklep.pl', 'https://sklep.pl/x', true],
    ['a store page that did not open', 'null', 'https://sklep.pl/x', true],
    ['a store page without an origin of its own', 'null', 'https://b2b.sklep.pl/x', true],
    ['an empty window', 'null', '', true],
    ['another site', 'https://obcy.example', 'https://obcy.example/', false],
    ['another site without an origin of its own', 'null', 'https://obcy.example/', false],
    ['another site whose address is not known', 'https://obcy.example', '', false],
    ['a look-alike host', 'null', 'https://sklep.pl.obcy.example/', false],
  ])('on %s', (_name, origin, url, may) => expect(mayExplain(home, origin, url)).toBe(may));
});

it('names the host a store moved to', () => {
  expect(movedMessage('sklep.com.pl')).toBe('hurtownia przeniosła się na inny adres: sklep.com.pl');
});
