import { describe, expect, it } from 'vitest';
import { browserUrl, cleanPageUrl, cleanTemplate, secureStoreUrl, siteRoot, tokenLike } from '../../src/core/storeUrl';
import { MAX_RECIPE_TEXT } from '../../src/shared/recipe';

const home = 'https://shop.invalid/';
const UUID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('tokenLike', () => {
  it.each([
    '9f8e7d6c5b4a39281706',
    'a1b2c3d4e5f6a7b8',
    'Xk29dLq0PzMn48Rt',
    '123456',
    'kod-0048123456',
    UUID,
    UUID.toUpperCase(),
    'eyJhbGciOiJIUzI1NiJ9',
    'eyJhbGciOi.eyJzdWIi.abc-_',
    'x=eyJhbGciOi',
  ])('catches %s', (s) => expect(tokenLike(s)).toBe(true));

  it.each([
    '', 'pl', 'login', 'moje-konto', 'logowanie', 'searchquery', 'szukaj.html', 'fraza=nie', 'advanced_search_result.php',
    'wyswietlacz-iphone-13-pro-max', 'bateria-samsung-galaxy-s22-ultra-5000-mah', 'wyświetlaczeoryginalne', 'czesciserwisowegsm',
    'SM-G998B', '12345', '2026-12-28', 'eyewear', 'eyelash-glue', 'Eyetracker', 'keyboard', 'moneyEuro', 'c-1234-bateria',
  ])('leaves %s alone', (s) => expect(tokenLike(s)).toBe(false));
});

describe('siteRoot', () => {
  it('gives the https start page of a web address, or null', () => {
    expect(siteRoot('http://jan:haslo@www.shop.invalid/a?b=c#d')).toBe('https://www.shop.invalid/');
    expect(siteRoot('https://shop.invalid:8443/a')).toBe('https://shop.invalid:8443/');
    for (const bad of ['', 'nie adres', 'about:blank', 'file:///C:/x', 'javascript:1']) expect(siteRoot(bad)).toBeNull();
  });
});

describe('secureStoreUrl', () => {
  it('gives the store page over https, without a user name and password', () => {
    expect(secureStoreUrl(home, 'http://jan:haslo@shop.invalid/p')).toBe('https://shop.invalid/p');
    expect(secureStoreUrl(home, 'https://shop.invalid/p?a=1#x')).toBe('https://shop.invalid/p?a=1#x');
    expect(secureStoreUrl(home, 'https://b2b.shop.invalid/')).toBe('https://b2b.shop.invalid/');
    expect(secureStoreUrl(home, 'https://shop.invalid:8443/p')).toBe('https://shop.invalid:8443/p');
  });

  it.each([
    'https://shop.invalid.evil.example/p',
    'https://eshop.invalid/p',
    'https://shop.invalid@evil.example/p',
    'https://evil.example\\@shop.invalid/p',
    // The port of an http address says nothing about where https answers.
    'http://shop.invalid:8080/p',
    'javascript:1',
    'file:///C:/x',
    'data:text/html,x',
    'nie adres',
    '',
  ])('refuses %s', (url) => expect(secureStoreUrl(home, url)).toBeNull());
});

describe('cleanPageUrl', () => {
  it('drops login and session parameters and the fragment', () => {
    expect(cleanPageUrl(home, 'https://shop.invalid/callback?code=DEMO#token')).toBe('https://shop.invalid/callback');
    expect(cleanPageUrl(home, 'https://shop.invalid/index.php?controller=authentication&back=x')).toBe(
      'https://shop.invalid/index.php?controller=authentication',
    );
    expect(cleanPageUrl(home, 'https://shop.invalid/login?dziwny=DEMO&route=account/login&%73id=DEMO&ROUTE=x')).toBe(
      'https://shop.invalid/login?route=account/login&ROUTE=x',
    );
    expect(cleanPageUrl(home, 'https://shop.invalid/login?mode=a;sid=DEMO&&page=2')).toBe('https://shop.invalid/login?page=2');
    expect(cleanPageUrl(home, `https://shop.invalid/login?mode=9f8e7d6c5b4a39281706&action=${UUID}&page=%ZZ`)).toBe('https://shop.invalid/login');
    expect(cleanPageUrl(home, 'http://jan:haslo@shop.invalid/login')).toBe('https://shop.invalid/login');
  });

  it('drops the parameter that holds a phrase in some stores, which a search address keeps', () => {
    expect(cleanPageUrl(home, 'https://shop.invalid/szukaj?fraza=bateria&page=2&%66RAZA=lcd&fraza')).toBe('https://shop.invalid/szukaj?page=2');
    const template = 'https://shop.invalid/szukaj?q={query}&fraza=nie';
    expect(cleanTemplate(home, template)).toBe(template);
  });

  it.each([
    'https://shop.invalid/s/9f8e7d6c5b4a39281706/login',
    'https://shop.invalid/s/%39f8e7d6c5b4a39281706/login',
    'https://shop.invalid/s/%2539f8e7d6c5b4a39281706/login',
    `https://shop.invalid/reset/${UUID}`,
    'https://shop.invalid/login;jsessionid=DEMO',
    'https://shop.invalid/login%3Bjsessionid=DEMO',
    'https://shop.invalid/sid=DEMO/login',
    'https://shop.invalid/login&token=DEMO',
    'https://shop.invalid/login%3Fcode=DEMO',
    'https://shop.invalid/%ZZ/login',
    'https://shop.invalid/login,sid=DEMO',
    'https://shop.invalid/login:sid=DEMO',
    'https://shop.invalid/logowanie/tester@example.test/abc',
    'https://shop.invalid/logowanie/tester%40example.test/abc',
    'https://shop.invalid/logowanie/tester%2540example.test/abc',
    'https://shop.invalid/login,sid:DEMO',
    'https://shop.invalid/login%2CSID%3DDEMO',
    'https://shop.invalid/login,lang=pl,%20token:DEMO/x',
    'https://obcy.example/login',
    `https://shop.invalid/${'p/'.repeat(300)}`,
    'nie adres',
    '',
  ])('gives the home page for %s', (url) => expect(cleanPageUrl(home, url)).toBe(home));

  it.each([
    'https://shop.invalid/',
    'https://www.shop.invalid/pl',
    'https://shop.invalid/customer/account/login/',
    'https://shop.invalid/moje-konto',
    'https://shop.invalid/logowanie',
    'https://shop.invalid/koszty-dostawy,p5.html',
    'https://shop.invalid/lang:pl/code,back,12.html',
    'https://shop.invalid/user/login',
    'https://shop.invalid/pl/customer/account/login.html',
    'https://shop.invalid/szukaj.html/fraza=nie/opis=nie',
    'https://shop.invalid/pl/c/%C5%81adowarki-do-telefon%C3%B3w/12',
    'https://shop.invalid/index.php?route=account/login&language=pl',
    'https://b2b.shop.invalid/klient/zaloguj',
  ])('leaves %s exactly as it is, also the second time', (url) => {
    expect(cleanPageUrl(home, url)).toBe(url);
    expect(cleanPageUrl(home, cleanPageUrl(home, url))).toBe(url);
  });
});

describe('a very long address', () => {
  // Long enough for a scan that is not linear to take many seconds.
  const long = 'a'.repeat(100_000);
  it.each([`${home}${long}`, `${home}?q=${long}`, `${home}${'a,'.repeat(50_000)}`])('is refused at once (%#)', (url) => {
    const from = performance.now();
    expect(cleanPageUrl(home, url)).toBe(home);
    expect(cleanTemplate(home, `${url}{query}`)).toBeNull();
    expect(performance.now() - from).toBeLessThan(1000);
  });

  it('may still be cleaned when what makes it long is left out', () => {
    const tracking = `utm_source=${'x'.repeat(6000)}`;
    expect(cleanPageUrl(home, `${home}szukaj?${tracking}&page=2`)).toBe(`${home}szukaj?page=2`);
    expect(cleanTemplate(home, `${home}szukaj?${tracking}&q={query}`)).toBe(`${home}szukaj?q={query}`);
  });
});

describe('parameters of common shop engines', () => {
  const names =
    'id_category id_lang submit submit_search per_page page_size items_per_page limitstart dgwt_wcas d szukajOpis szukaj_opis in_desc'.split(' ');

  it.each(names)('keeps %s with an ordinary value', (name) => {
    const template = `https://shop.invalid/?${name}=1&q={query}`;
    expect(cleanTemplate(home, template)).toBe(template);
  });

  it.each(names)('refuses %s with a token-like value', (name) => {
    expect(cleanTemplate(home, `https://shop.invalid/?${name}=9f8e7d6c5b4a39281706&q={query}`)).toBeNull();
  });

  it.each(names)('leaves %s in the address of a page, but not with a token-like value', (name) => {
    expect(cleanPageUrl(home, `https://shop.invalid/login?${name}=1&sid=DEMO`)).toBe(`https://shop.invalid/login?${name}=1`);
    expect(cleanPageUrl(home, `https://shop.invalid/login?${name}=9f8e7d6c5b4a39281706`)).toBe('https://shop.invalid/login');
  });
});

describe('cleanTemplate', () => {
  it.each([
    ['https://shop.invalid/?q={query}&sid=DEMO', 'https://shop.invalid/?q={query}'],
    ['https://shop.invalid/?%73id=DEMO&q={query}', 'https://shop.invalid/?q={query}'],
    ['https://shop.invalid/?PHPSESSID=DEMO&q={query}&UTM_Source=DEMO&csrfToken=DEMO&returnUrl=%2FDEMO&auth_key=DEMO', 'https://shop.invalid/?q={query}'],
    ['https://shop.invalid/?q={query}#DEMO', 'https://shop.invalid/?q={query}'],
    ['https://shop.invalid/szukaj/{query}?gclid=DEMO', 'https://shop.invalid/szukaj/{query}'],
    ['https://shop.invalid/?&q={query}&&page=1&', 'https://shop.invalid/?q={query}&page=1'],
    // What is being searched may be called anything, also like something that is otherwise dropped.
    ['https://shop.invalid/?code={query}&sid=DEMO', 'https://shop.invalid/?code={query}'],
  ])('cleans %s', (dirty, clean) => {
    expect(cleanTemplate(home, dirty)).toBe(clean);
    expect(cleanTemplate(home, clean)).toBe(clean);
  });

  it.each([
    '/pl/searchquery/{query}/1/desc/5',
    '/szukaj.html/szukaj={query}/fraza=nie/opis=nie',
    '/szukaj?controller=search&orderby=position&orderway=desc&search_query={query}',
    '/?f=&a=sklep&k=0&q={query}',
    '/?s={query}&post_type=product&min_price=1',
    '/search?phrase={query}&inDesc=true',
    '/index.php?route=product/search&search={query}&Category_ID=0',
    '/s?cat=A%2FB&q={query}&match=wszystkie%20s%C5%82owa&type=nowe+lub+u%C5%BCywane',
    '/szukaj?tx_solr%5Bq%5D={query}&page=1',
    '/pl/c/%C5%81adowarki/szukaj/{query}.html',
    '/szukaj?{query}',
    '?q={query}',
    '/bateria,123.html?q={query}',
    '/szukaj,{query},1.html',
    '/szukaj,code={query}',
    '/szukaj?q=nazwa:{query},1',
    '/szukaj?q={query}&sort=code:asc',
    '/szukaj?q={query}&order=ref:desc',
    '/szukaj?q=author:{query}',
    '/szukaj?q=code:{query}',
    '/szukaj/author:jan/{query}',
    '/advanced_search_result.php?keywords={query}',
  ])('keeps the order and the encoding of %s', (path) => {
    const template = `https://shop.invalid${path}`;
    expect(cleanTemplate(home, template)).toBe(template);
  });

  it.each([
    ['an unknown parameter', 'https://shop.invalid/?q={query}&dziwny=1'],
    ['an unknown parameter without a value', 'https://shop.invalid/?q={query}&dziwny'],
    ['a phrase in the fragment', 'https://shop.invalid/#/szukaj/{query}'],
    ['no phrase', 'https://shop.invalid/?q='],
    ['a repeated phrase', 'https://shop.invalid/{query}?q={query}'],
    ['a phrase repeated in the fragment', 'https://shop.invalid/?q={query}#{query}'],
    ['a phrase in the host', 'https://{query}.shop.invalid/?q=1'],
    ['a phrase in the port', 'https://shop.invalid:{query}/'],
    ['a phrase as the user name', 'https://{query}@shop.invalid/'],
    ['a phrase in a parameter name', 'https://shop.invalid/?{query}=1'],
    ['a user name and password', 'https://jan:DEMO@shop.invalid/?q={query}'],
    ['http', 'http://shop.invalid/?q={query}'],
    ['a foreign host', 'https://shop.invalid.evil.example/?q={query}'],
    ['a foreign host behind a user name', 'https://shop.invalid@evil.example/?q={query}'],
    ['a backslash', 'https://shop.invalid\\@evil.example/?q={query}'],
    ['a space', 'https://shop.invalid/?q={query}&mode=a b'],
    ['a line break', 'https://shop.invalid/?q={query}\n'],
    ['no slashes', 'https:shop.invalid/?q={query}'],
    ['no host', 'https:///shop.invalid/?q={query}'],
    ['a parameter after ;', 'https://shop.invalid/?q={query};sid=DEMO'],
    ['a parameter before ;', 'https://shop.invalid/?sid=DEMO;q={query}'],
    ['an encoded ; in a value', 'https://shop.invalid/?q={query}&mode=a%3Bsid=DEMO'],
    ['a second ? after the phrase', 'https://shop.invalid/?q={query}?sid=DEMO'],
    ['something glued to the phrase', 'https://shop.invalid/?q=9f8e7d6c5b4a39281706{query}'],
    ['a token in a known parameter', 'https://shop.invalid/?q={query}&mode=9f8e7d6c5b4a39281706'],
    ['a long number in a known parameter', 'https://shop.invalid/?q={query}&cat=123456'],
    ['a value that cannot be decoded', 'https://shop.invalid/?q={query}&mode=%B3'],
    ['a name that cannot be decoded', 'https://shop.invalid/?q={query}&%B3=1'],
    ['a doubly encoded name', 'https://shop.invalid/?q={query}&%2573id=DEMO'],
    ['a long value', `https://shop.invalid/?q={query}&mode=${'a'.repeat(41)}`],
    ['; in the path', 'https://shop.invalid/szukaj;jsessionid=DEMO?q={query}'],
    ['a token in the path', 'https://shop.invalid/s/9f8e7d6c5b4a39281706/szukaj?q={query}'],
    ['an encoded token in the path', 'https://shop.invalid/s/%39f8e7d6c5b4a39281706/szukaj?q={query}'],
    ['a session name in the path', 'https://shop.invalid/szukaj/sid=DEMO/{query}'],
    ['a session name after a comma in the path', 'https://shop.invalid/szukaj,sid=DEMO,{query}'],
    ['a session name after a colon in the path', 'https://shop.invalid/szukaj:sid:DEMO/{query}'],
    ['a session name after the phrase in the path', 'https://shop.invalid/szukaj,{query},sid=DEMO'],
    ['a session name glued to the phrase', 'https://shop.invalid/?q={query},sid:DEMO'],
    ['an encoded session name glued to the phrase', 'https://shop.invalid/?q={query}%2CSID%3ADEMO'],
    ['a login code after a colon in the path', 'https://shop.invalid/szukaj,code:DEMO/{query}'],
    ['an authorization after a colon', 'https://shop.invalid/?q={query},authorization:DEMO'],
    ['a session name in the name of the phrase', 'https://shop.invalid/?sid:DEMO,q={query}'],
    ['a session name in a known parameter', 'https://shop.invalid/?q={query}&mode=a,sid:DEMO'],
    ['a path that cannot be decoded', 'https://shop.invalid/%ZZ/{query}'],
    ['too much text', `https://shop.invalid/${'p/'.repeat(MAX_RECIPE_TEXT / 2)}{query}`],
    ['not an address', 'nie adres {query}'],
    ['an empty text', ''],
  ])('refuses %s', (_name, template) => expect(cleanTemplate(home, template)).toBeNull());
});

describe('browserUrl', () => {
  it.each([
    ['https://shop.invalid/p/1?sid=TEST&token=TEST&kolor=2#access_token=TEST', 'https://shop.invalid/p/1?kolor=2'],
    ['https://shop.invalid/p/1?PHPSESSID=a&jsessionid=b&session_id=c&sess=d&static_token=e&_token=f&id_token=g&csrf_x=h&ticket=i&auth_key=j', 'https://shop.invalid/p/1'],
    ['https://shop.invalid/p/1?%73id=TEST&a=1&&b', 'https://shop.invalid/p/1?a=1&&b'],
    ['https://shop.invalid/p/1?dalej=%2Fkonto%3Fsid%3DTEST&a=1;sid=TEST&b=2', 'https://shop.invalid/p/1?b=2'],
    ['https://shop.invalid/p/1#/konto?token=TEST', 'https://shop.invalid/p/1'],
    ['https://shop.invalid/p/1#%61ccess_token=TEST', 'https://shop.invalid/p/1'],
    ['https://jan:haslo@shop.invalid/p/1', 'https://shop.invalid/p/1'],
  ])('leaves the session out of %s', (url, clean) => expect(browserUrl(url)).toBe(clean));

  it.each([
    'https://shop.invalid/p/1',
    'https://shop.invalid/index.php?id_product=12&controller=product#/1-kolor-czarny/26-rozmiar-m',
    'https://shop.invalid/p?code=ABC&key=1&ref=x&state=nowy&author=Lem&hash=2&q=a+b%20c&%ZZ=1',
    'https://shop.invalid/token-ring/session-bag,p,123456.html?sort=price:desc#opis',
  ])('does not touch %s', (url) => expect(browserUrl(url)).toBe(url));

  it.each([
    'https://shop.invalid/p/1;jsessionid=TEST',
    'https://shop.invalid/p/1%3Bjsessionid=TEST?a=1',
    'https://shop.invalid/sid=TEST/p/1',
    'https://shop.invalid/p,sid:TEST',
    'nie adres',
  ])('gives nothing for %s: what identifies the session is in its path', (url) => expect(browserUrl(url)).toBeNull());

  it('leaves out what a login hands over as well when the address is one', () => {
    const url = 'https://konto.invalid/authorize?client_id=sklep&code=a&state=b&nonce=c&login_hint=jan&SAMLRequest=d&RelayState=e#state=f';
    expect(browserUrl(url, { login: true })).toBe('https://konto.invalid/authorize?client_id=sklep');
  });
});
