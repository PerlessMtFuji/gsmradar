// @vitest-environment jsdom
// The page scripts run in the store page's isolated world; here they run on a test document through window.eval.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({}));
const { SearchFieldMissing } = await import('../../src/core/runner');
const { createTeachPage, pageScripts, waitForCard } = await import('../../src/main/teachPage');

const run = (code: string): unknown => window.eval(code);
// jsdom cannot navigate: test pages never really submit.
const noSubmit = (e: Event): void => e.preventDefault();
beforeAll(() => document.addEventListener('submit', noSubmit));
afterAll(() => document.removeEventListener('submit', noSubmit));

function type(input: HTMLInputElement, value: string): void {
  input.focus();
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
const enter = (el: Element): boolean =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));

afterEach(() => {
  run(pageScripts.highlight(null));
  run('delete window.__wcTeach');
  document.body.innerHTML = '';
});

/** What the user pointing at `el` gives. */
function pointAt(part: 'field' | 'button', el: Element): string | null {
  for (const old of document.querySelectorAll('[data-wc-pick]')) old.removeAttribute('data-wc-pick');
  el.setAttribute('data-wc-pick', '1');
  return run(pageScripts.pointed(part)) as string | null;
}
const $ = (selector: string): HTMLElement => document.querySelector<HTMLElement>(selector)!;
const found = (selector: string | null): Element[] => (selector === null ? [] : [...document.querySelectorAll(selector)]);

describe('what the page scripts never do', () => {
  it('has no script that watches the page', () => {
    for (const gone of ['watch', 'stopWatch', 'peekWatch']) expect(pageScripts).not.toHaveProperty(gone);
  });

  it.each([
    ['a one-time code', '<form><input name="otp"><button>Dalej</button></form>'],
    ['the first step of a login', '<form action="/login"><input name="login" type="text"><button>Dalej</button></form>'],
    ['a password shown on a click', '<form><input name="haslo" type="password"><button>Zaloguj</button></form>'],
    ['a login without a form', '<div><input name="konto" type="text"><input type="password"><button>Zaloguj</button></div>'],
  ])('%s typed in the page goes nowhere', (_name, html) => {
    const logged = (['debug', 'log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => undefined));
    document.body.innerHTML = html;
    const answers: unknown[] = [];
    for (const input of document.querySelectorAll('input')) {
      if (input.name === 'haslo') input.type = 'text';
      type(input, '123456');
      enter(input);
      answers.push(pointAt('field', input), pointAt('button', input), pointAt('button', $('button')));
      run(pageScripts.pick);
      type(input, '1234567');
      enter(input);
      run(pageScripts.stopPick);
    }
    $('button').click();
    for (const answer of answers) expect(answer === null || typeof answer === 'string').toBe(true);
    expect(JSON.stringify(answers)).not.toContain('123456');
    expect(run('JSON.stringify(window.__wcTeach)')).not.toContain('123456');
    for (const spy of logged) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
});

describe('pointed: the search field', () => {
  it('gives a selector of exactly that field, and nothing else', () => {
    document.body.innerHTML = '<header><div class="search"><input class="search-input"></div></header><input class="search-input">';
    const answer = pointAt('field', $('header input'));
    expect(found(answer)).toEqual([$('header input')]);
  });

  it('takes a frame or a label with one field in it for the field', () => {
    document.body.innerHTML =
      '<div id="ramka"><span id="ikona"><i></i></span><div><input id="q" type="search"><input type="hidden" name="token"><button>Szukaj</button></div></div>' +
      '<label id="w"><span id="napis">Szukaj</span><input id="r"></label><label id="dla" for="s"><b id="tekst">Szukaj</b></label><p><input id="s"></p>';
    for (const [clicked, field] of [['#ramka', '#q'], ['#w', '#r'], ['#napis', '#r'], ['#dla', '#s'], ['#tekst', '#s']] as const) {
      expect(found(pointAt('field', $(clicked))), clicked).toEqual([$(field)]);
    }
    expect(pointAt('field', $('#ikona'))).toBeNull();
    expect(pointAt('field', $('button'))).toBeNull();
  });

  it('gives nothing for a frame with two fields, or when nothing was clicked', () => {
    document.body.innerHTML = '<div id="ramka"><input id="a"><input id="b"></div>';
    expect(pointAt('field', $('#ramka'))).toBeNull();
    $('#ramka').removeAttribute('data-wc-pick');
    expect(run(pageScripts.pointed('field'))).toBeNull();
    expect(run(pageScripts.pointed('button'))).toBeNull();
  });

  it('refuses passwords, fields of a login and account fields', () => {
    document.body.innerHTML =
      '<form><input id="login"><input id="haslo" type="password"></form>' +
      '<form><input id="szukaj" type="search" name="q"><input type="password"></form>' +
      '<div class="login"><div id="obok"><input id="u"></div><div><input type="password"></div></div>' +
      '<input id="mail" type="email"><input id="konto" autocomplete="username"><input id="kod" autocomplete="one-time-code"><textarea id="t"></textarea>';
    for (const id of ['login', 'haslo', 'szukaj', 'obok', 'u', 'mail', 'konto', 'kod', 't']) {
      expect(pointAt('field', $(`#${id}`)), id).toBeNull();
    }
    expect(pointAt('field', $('form'))).toBeNull();
  });

  it('takes a search box that sits next to a login widget in the header', () => {
    document.body.innerHTML =
      '<header><div class="top">' +
      '<form class="szukaj"><input name="q" placeholder="Szukaj produktu"><button type="submit">Szukaj</button></form>' +
      '<div class="login"><input id="u" type="text"><input type="password"><button>Zaloguj</button></div>' +
      '</div></header>';
    for (const clicked of ['input[name="q"]', 'form', 'header']) expect(found(pointAt('field', $(clicked))), clicked).toEqual([$('input[name="q"]')]);
  });

  it('every way a field looks like a search box exempts it from the nearby-password rule', () => {
    for (const field of [
      '<input type="search">',
      '<input role="searchbox">',
      '<input name="searchTerm">',
      '<input id="szukaj-fraza">',
      '<input placeholder="Wpisz QUERY">',
      '<input aria-label="Search">',
      '<input name="q">',
      '<input id="s">',
    ]) {
      document.body.innerHTML = `<div><div>${field}<input type="password"></div></div>`;
      const input = $('input:not([type=password])');
      expect(found(pointAt('field', input)), field).toEqual([input]);
    }
  });
});

describe('pointed: the button', () => {
  it('gives the nearest element that takes clicks', () => {
    document.body.innerHTML =
      '<form id="a"><button><svg><path/></svg></button></form><form id="b"><button><i></i></button><input type="submit"><input type="image"></form>' +
      '<a id="odnosnik"><span></span></a><div role="button" id="rola"><b></b></div>';
    for (const [clicked, button] of [
      ['path', '#a button'], ['#b i', '#b button'], ['[type=submit]', '[type=submit]'], ['[type=image]', '[type=image]'], ['span', '#odnosnik'], ['b', '#rola'],
    ] as const) {
      expect(found(pointAt('button', $(clicked))), clicked).toEqual([$(button)]);
    }
  });

  it('takes an element with nothing to tell it is a button as it is, but never a field or the whole page', () => {
    document.body.innerHTML = '<div class="lupa"><svg><path/></svg></div><input id="q">';
    // Only an HTML element can be clicked by the program.
    expect(found(pointAt('button', $('path')))).toEqual([$('.lupa')]);
    expect(pointAt('button', $('#q'))).toBeNull();
    expect(pointAt('button', document.body)).toBeNull();
    document.body.removeAttribute('data-wc-pick');
  });
});

describe('pointed: a button of a login', () => {
  it('is refused however it belongs to a form with a password field', () => {
    document.body.innerHTML =
      '<form id="login"><input><input type="PASSWORD"><button id="a"><i></i></button><input id="b" type="submit"><a id="c">OK</a><span id="d">OK</span></form>' +
      '<button id="e" form="login">OK</button><form id="kod"><input name="otp"><button id="f">OK</button></form><input type="password" form="kod">';
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) expect(pointAt('button', $(`#${id}`)), id).toBeNull();
    expect(pointAt('button', $('#a i'))).toBeNull();
  });

  it('leaves the button of a search next to a login', () => {
    document.body.innerHTML = '<header><form><input name="q"><button id="szukaj">Szukaj</button></form><form><input type="password"><button>Zaloguj</button></form></header>';
    expect(found(pointAt('button', $('#szukaj')))).toEqual([$('#szukaj')]);
  });
});

describe('pick', () => {
  it('stamps the clicked element without running the page', () => {
    document.body.innerHTML = '<div class="card"><span class="price">189,00 zł</span></div>';
    const price = document.querySelector<HTMLElement>('.price')!;
    const pageClick = vi.fn();
    price.onclick = pageClick;
    document.addEventListener('click', pageClick);
    run(pageScripts.pick);
    expect(run(pageScripts.pollPick)).toBe('waiting');
    price.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    const clicked = price.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(clicked).toBe(false); // default prevented
    expect(pageClick).not.toHaveBeenCalled();
    expect(price.getAttribute('data-wc-pick')).toBe('1');
    expect(run(pageScripts.pollPick)).toBe('picked');
    // Pointing is over: clicks reach the page again and nothing of ours is left on it.
    price.click();
    expect(pageClick).toHaveBeenCalled();
    expect(document.querySelector('[data-wc-overlay]')).toBeNull();
    document.removeEventListener('click', pageClick);
  });

  it('a new pick clears the previous one; Esc interrupts', () => {
    document.body.innerHTML = '<p id="a">a</p><p id="b">b</p>';
    run(pageScripts.pick);
    document.getElementById('a')!.click();
    run(pageScripts.pick);
    expect(document.querySelectorAll('[data-wc-pick]')).toHaveLength(0);
    document.getElementById('b')!.click();
    expect([...document.querySelectorAll('[data-wc-pick="1"]')].map((e) => e.id)).toEqual(['b']);
    run(pageScripts.pick);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(run(pageScripts.pollPick)).toBe('cancelled');
    expect(document.querySelectorAll('[data-wc-pick]')).toHaveLength(0);
  });

  it('says there is no pick when the page was replaced', () => {
    run('delete window.__wcTeach');
    expect(run(pageScripts.pollPick)).toBe('none');
  });
});

describe('highlight and snapshot', () => {
  const page =
    '<ul><li class="card"><a class="name" href="/p/1">LCD</a><b class="price">1 zł</b></li>' +
    '<li class="card"><a class="name" href="/p/2">LCD 2</a><b class="price">2 zł</b></li></ul>';

  it('marks with an overlay outside the cards, and snapshots never contain it', () => {
    document.body.innerHTML = page;
    const before = document.querySelector('.card')!.outerHTML;
    run(pageScripts.highlight({ card: '.card', fields: ['.name', '.price'] }));
    const overlay = document.querySelectorAll('[data-wc-overlay]');
    expect(overlay.length).toBeGreaterThan(0);
    for (const o of overlay) expect(o.closest('.card')).toBeNull();
    expect(document.querySelector('.card')!.outerHTML).toBe(before);
    const html = run(pageScripts.snapshot) as string;
    expect(html).not.toContain('data-wc-overlay');
    expect(html).toContain('class="card"');
    // The marks stay on the live page.
    expect(document.querySelector('[data-wc-overlay]')).not.toBeNull();
    run(pageScripts.highlight(null));
    expect(document.querySelector('[data-wc-overlay]')).toBeNull();
  });

  it('never holds what was typed or chosen in the page', () => {
    document.body.innerHTML =
      '<input id="a"><input id="b" type="password" value="z-serwera"><textarea id="t"></textarea><div id="e" contenteditable="true"></div>' +
      '<p contenteditable="false">Bateria</p><select><option value="x1">A</option><option id="o" value="x2">B</option></select><input id="c" type="checkbox">';
    // Frameworks copy what is typed into the attribute or the text of the element.
    $('#a').setAttribute('value', 'KOD123456');
    $('#b').setAttribute('value', 'KOD123456');
    $('#t').textContent = 'KOD123456';
    $('#e').innerHTML = 'KOD<b>123456</b>';
    $('#o').setAttribute('selected', '');
    $('#c').setAttribute('checked', '');
    const before = document.documentElement.outerHTML;
    const html = run(pageScripts.snapshot) as string;
    expect(html).not.toMatch(/KOD|123456|z-serwera|x2| selected| checked/);
    expect(html).toContain('Bateria');
    expect(document.documentElement.outerHTML).toBe(before);
  });

  it('keeps the rest: the base address, links, names, the pick and what is for browsers without scripts', () => {
    const base = document.createElement('base');
    base.href = 'https://sklep.pl/pl/';
    document.head.append(base);
    document.body.innerHTML = '<div id="lista" class="card a"><a href="p/1" data-wc-pick="1">LCD &amp; ramka</a><img data-src="1.jpg"><noscript></noscript></div>';
    // As a browser that runs scripts has it: one text.
    $('noscript').textContent = '<img src="1.jpg">';
    const html = run(pageScripts.snapshot) as string;
    base.remove();
    expect(html).toContain('<base href="https://sklep.pl/pl/">');
    expect(html).toContain('<a href="p/1" data-wc-pick="1">LCD &amp; ramka</a><img data-src="1.jpg"><noscript><img src="1.jpg"></noscript></div>');
    expect(html).toContain('<div id="lista" class="card a">');
  });

  it('does not touch the page, and nothing in it reacts', async () => {
    let made = 0;
    customElements.define('sklep-licznik', class extends HTMLElement {
      constructor() {
        super();
        made++;
      }
    });
    document.body.innerHTML = '<sklep-licznik>5</sklep-licznik><input value="x">';
    run(pageScripts.highlight({ card: 'sklep-licznik', fields: [] }));
    expect(made).toBe(1);
    const changed = vi.fn();
    const observer = new MutationObserver(changed);
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    expect(run(pageScripts.snapshot)).toContain('<sklep-licznik>5</sklep-licznik>');
    await Promise.resolve();
    observer.disconnect();
    expect(changed).not.toHaveBeenCalled();
    expect(made).toBe(1);
  });

  it('counts the password fields without copying the page', () => {
    document.body.innerHTML = '<input type="password"><form><input type="PASSWORD"></form><input>';
    // Written by a script it is there, but nobody sees it.
    const hidden = document.createElement('noscript');
    hidden.append(document.createElement('div'));
    hidden.firstElementChild!.innerHTML = '<input type="password">';
    document.body.append(hidden);
    expect(hidden.querySelector('input')).not.toBeNull();
    expect(run(pageScripts.look)).toBe(2);
  });

  it('gives the address of a page only when it has a password field, and nothing that is in the field', () => {
    document.body.innerHTML = '<input type="text" value="KOD">';
    expect(run(pageScripts.loginPage)).toBeNull();
    document.body.innerHTML = '<form><input type="PASSWORD" value="KOD"></form>';
    expect(run(pageScripts.loginPage)).toBe(window.location.href);
  });

  it('a mark that does not fit the page draws nothing and does not throw', () => {
    document.body.innerHTML = page;
    expect(() => run(pageScripts.highlight({ card: '[[bad', fields: [] }))).not.toThrow();
    expect(() => run(pageScripts.highlight({ card: '.missing', fields: ['.x'] }))).not.toThrow();
    expect(() => run(pageScripts.highlight('nonsense'))).not.toThrow();
  });

  it('stopping the pick lets clicks through again, stamps nothing and says so', () => {
    document.body.innerHTML = page;
    run(pageScripts.pick);
    expect(run(pageScripts.pollPick)).toBe('waiting');
    run(pageScripts.stopPick);
    expect(run(pageScripts.pollPick)).toBe('stopped');
    expect(document.querySelector('[data-wc-overlay]')).toBeNull();
    const price = document.querySelector<HTMLElement>('.price')!;
    let reached = false;
    price.addEventListener('click', () => (reached = true));
    price.click();
    expect(reached).toBe(true);
    expect(document.querySelector('[data-wc-pick]')).toBeNull();
    expect(run(pageScripts.pollPick)).toBe('stopped');
  });

  it('stopping when no pick runs changes nothing', () => {
    document.body.innerHTML = page;
    expect(() => run(pageScripts.stopPick)).not.toThrow();
    run(pageScripts.pick);
    document.querySelector<HTMLElement>('.price')!.click();
    run(pageScripts.stopPick);
    // A pick already made stays made.
    expect(run(pageScripts.pollPick)).toBe('picked');
  });

  it('the snapshot keeps the pick stamp', () => {
    document.body.innerHTML = page;
    run(pageScripts.pick);
    document.querySelector<HTMLElement>('.price')!.click();
    expect(run(pageScripts.snapshot) as string).toContain('data-wc-pick="1"');
  });
});

describe('main process side', () => {
  it('waits for cards, says a verification first, and gives up at the deadline', async () => {
    const seen: string[][] = [];
    const probe = (hits: Array<string | null>) => ({
      probe: async (s: string[]) => {
        seen.push(s);
        return hits.shift() ?? null;
      },
    });
    expect(await waitForCard(probe(['#challenge-form']), '.card', Date.now() + 1000)).toBe('challenge');
    expect(seen[0]).toEqual(['#challenge-form', '#challenge-running', 'iframe[src*="challenges.cloudflare.com"]', '.card']);
    expect(await waitForCard(probe([null, '.card']), '.card', Date.now() + 5000)).toBe('results');
    expect(await waitForCard(probe([]), '.card', Date.now() - 1)).toBe('nothing');
  });
});

describe('only in the store', () => {
  const HOME = 'https://sklep.pl/';
  const SSO = 'https://konto.example/login';

  /** A page whose scripts are only written down; `answer` says what they return. */
  function fakePage(url: string, answer: (code: string) => unknown = () => null) {
    const ran: string[] = [];
    const ready = new Set<() => void>();
    const everyReady: Array<() => void> = [];
    const run = async (code: string): Promise<unknown> => {
      ran.push(`${wc.url} ${code}`);
      return answer(code);
    };
    const wc = {
      url,
      loading: false,
      destroyed: false,
      getURL: () => wc.url,
      getTitle: () => 'Sklep',
      mainFrame: {
        get url(): string {
          return wc.url;
        },
        executeJavaScript: (code: string) => run(code),
      },
      isLoading: () => wc.loading,
      isLoadingMainFrame: () => wc.loading,
      isDestroyed: () => wc.destroyed,
      stop: vi.fn(() => void (wc.loading = false)),
      on: (event: string, cb: () => void) => void (event === 'dom-ready' && everyReady.push(cb)),
      once: (_event: string, cb: () => void) => void ready.add(cb),
      off: (_event: string, cb: () => void) => void ready.delete(cb),
      executeJavaScript: (code: string) => run(code),
      executeJavaScriptInIsolatedWorld: (_world: number, [{ code }]: [{ code: string }]) => run(code),
    };
    const guard = { load: vi.fn(async (_url: string): Promise<void> => undefined), refusedHost: (): string | null => null };
    const page = createTeachPage(wc as unknown as Electron.WebContents, HOME, guard);
    return { wc, ran, ready, guard, page, domReady: () => [...everyReady, ...ready].forEach((cb) => cb()) };
  }

  it.each([SSO, 'https://sklep.pl.example/', 'http://sklep.pl/', '', 'about:blank'])('runs nothing on %j', async (url) => {
    const t = fakePage(url);
    await expect(t.page.snapshot()).rejects.toThrow();
    await t.page.highlight({ card: '.card', fields: [] });
    await t.page.highlight(null);
    const picking = t.page.pick();
    await expect(t.page.pointed('field')).rejects.toThrow();
    await expect(t.page.look()).rejects.toThrow();
    expect(await t.page.search({ kind: 'url', url: `${HOME}szukaj` }, '.card', 250)).toBe('nothing');
    expect(await t.page.search({ kind: 'url', url: `${HOME}szukaj` }, '.card', 250, { settleMs: 50 })).toBe('nothing');
    await t.page.stopPick();
    expect(await picking).toBe('superseded');
    expect(t.ran).toEqual([]);
  });

  it('reads and marks pages of the store and its subdomains', async () => {
    const t = fakePage('https://b2b.sklep.pl/x', () => '<html></html>');
    expect(await t.page.snapshot()).toEqual({ html: '<html></html>', url: 'https://b2b.sklep.pl/x' });
    await t.page.highlight(null);
    expect(t.ran).toHaveLength(2);
  });

  it('looks at the address again after waiting for a page to load', async () => {
    const t = fakePage(HOME);
    // Also when something has run before, with nothing to wait for.
    await t.page.highlight(null);
    t.ran.length = 0;
    t.wc.loading = true;
    const reading = t.page.snapshot();
    const marking = t.page.highlight(null);
    setTimeout(() => {
      t.wc.url = SSO;
      t.wc.loading = false;
    }, 50);
    await expect(reading).rejects.toThrow();
    await marking;
    expect(t.ran).toEqual([]);
  });

  it('does not wait for a page that is gone', async () => {
    const t = fakePage(HOME);
    t.wc.loading = true;
    setTimeout(() => (t.wc.destroyed = true), 50);
    await expect(t.page.snapshot()).rejects.toThrow();
  });

  it('drops a pick when the page leaves the store, and points again only once it is back', async () => {
    let state = 'waiting';
    const t = fakePage(HOME, (code) => (code === pageScripts.pollPick ? state : undefined));
    const first = t.page.pick();
    await vi.waitFor(() => expect(t.ran.some((r) => r.endsWith(pageScripts.pollPick))).toBe(true));
    t.wc.url = SSO;
    expect(await first).toBe('superseded');
    const before = t.ran.length;
    const second = t.page.pick();
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(t.ran).toHaveLength(before);
    t.wc.url = HOME;
    state = 'picked';
    expect(await second).toBe(true);
    expect(t.ran.every((r) => r.startsWith(HOME))).toBe(true);
  });

  it('says whose page is shown while a pick waits outside the store, once for each host', async () => {
    const t = fakePage(SSO, (code) => (code === pageScripts.pollPick ? 'picked' : undefined));
    const said: Array<string | null> = [];
    const picking = t.page.pick((host) => said.push(host));
    const at = async (url: string, expected: Array<string | null>): Promise<void> => {
      t.wc.url = url;
      await vi.waitFor(() => expect(said).toEqual(expected));
    };
    await at(SSO, ['konto.example']);
    await new Promise((resolve) => setTimeout(resolve, 500));
    await at('https://nowy.example:8443/x', ['konto.example', 'nowy.example:8443']);
    // Nothing shown is nobody's page.
    await at('', ['konto.example', 'nowy.example:8443', null]);
    await at(SSO, ['konto.example', 'nowy.example:8443', null, 'konto.example']);
    await at(HOME, ['konto.example', 'nowy.example:8443', null, 'konto.example', null]);
    expect(await picking).toBe(true);
    said.length = 0;
    expect(await t.page.pick((host) => said.push(host))).toBe(true);
    expect(said).toEqual([]);
  });

  it('stops waiting for cards on a page that left the store', async () => {
    const t = fakePage(HOME);
    const searching = t.page.search({ kind: 'url', url: HOME }, '.card', 700);
    await vi.waitFor(() => expect(t.ran).toHaveLength(1));
    t.wc.url = SSO;
    expect(await searching).toBe('nothing');
    expect(t.ran).toHaveLength(1);
  });

  it('never types the phrase into a page outside the store', async () => {
    vi.useFakeTimers();
    try {
      const t = fakePage(SSO);
      const searching = expect(t.page.search({ kind: 'form', url: HOME, inputSelector: '#q', query: 'lcd' }, '.card', 1000)).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(11_000);
      await searching;
      expect(t.ran).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says where the store has moved, always over https', async () => {
    const t = fakePage('');
    t.guard.load.mockRejectedValue(new Error('refused'));
    t.guard.refusedHost = () => 'sklep.com.pl';
    expect(await t.page.load(HOME)).toEqual({ ok: false, title: '', movedTo: 'https://sklep.com.pl/' });
    // The page opened first and then wanted to go on by itself.
    t.guard.load.mockResolvedValue(undefined);
    t.guard.refusedHost = () => null;
    t.wc.url = HOME;
    setTimeout(() => (t.guard.refusedHost = () => 'sklep.com.pl'), 100);
    expect(await t.page.load(HOME)).toMatchObject({ movedTo: 'https://sklep.com.pl/' });
    t.guard.refusedHost = () => null;
    expect(await t.page.load(HOME)).toEqual({ ok: true, title: 'Sklep', url: HOME });
  });

  it('waits for a slow script move while the page is loading, but not for ever', async () => {
    vi.useFakeTimers();
    try {
      const t = fakePage(HOME);
      t.wc.loading = true;
      setTimeout(() => {
        t.guard.refusedHost = () => 'sklep.com.pl';
        t.wc.loading = false;
      }, 1800);
      const moving = t.page.load(HOME);
      await vi.advanceTimersByTimeAsync(2500);
      expect(await moving).toMatchObject({ movedTo: 'https://sklep.com.pl/' });

      // A picture that never comes.
      t.guard.refusedHost = () => null;
      t.wc.loading = true;
      const from = Date.now();
      const loading = t.page.load(HOME).then((r) => ({ r, took: Date.now() - from }));
      await vi.advanceTimersByTimeAsync(10_000);
      const { r, took } = await loading;
      expect(r).toEqual({ ok: true, title: 'Sklep', url: HOME });
      expect(took).toBeGreaterThan(1800);
      expect(took).toBeLessThanOrEqual(5000);
      // A page that has loaded is not held up.
      t.wc.loading = false;
      const again = Date.now();
      const quick = t.page.load(HOME).then(() => Date.now() - again);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await quick).toBeLessThan(800);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says where the page is and how many password fields it has', async () => {
    expect(await fakePage(`${HOME}x`, () => 2).page.look()).toEqual({ url: `${HOME}x`, passwordFields: 2 });
    for (const odd of [null, '2', -1, 1.5]) await expect(fakePage(HOME, () => odd).page.look()).rejects.toThrow();
  });

  describe('the login page', () => {
    /** A store where the pages in `withPassword` have a password field; `open` shows a page and lets the check end. */
    function site(...withPassword: string[]) {
      /** What the script answers. */
      const answers: { current: () => unknown } = { current: () => (withPassword.includes(t.wc.url) ? t.wc.url : null) };
      const t: ReturnType<typeof fakePage> = fakePage('', () => answers.current());
      const open = async (url: string): Promise<void> => {
        t.wc.url = url;
        t.domReady();
        await new Promise((resolve) => setTimeout(resolve, 0));
      };
      return { ...t, open, answers };
    }
    const LOGIN = `${HOME}logowanie?back=x`;

    it('is the last page of the store with a password field, whatever opens later', async () => {
      const t = site(HOME, LOGIN);
      expect(t.page.loginPage()).toBeNull();
      await t.open(HOME);
      expect(t.page.loginPage()).toBe(HOME);
      await t.open(LOGIN);
      await t.open(`${HOME}callback?code=DEMO#token`);
      expect(t.page.loginPage()).toBe(LOGIN);
      expect(t.ran.every((r) => r.endsWith(pageScripts.loginPage))).toBe(true);
    });

    it('is never a page of another site, and no script runs there', async () => {
      const t = site(SSO);
      await t.open(SSO);
      expect(t.ran).toEqual([]);
      expect(t.page.loginPage()).toBeNull();
    });

    it('is the address the field was found at, also when the page goes on meanwhile', async () => {
      const t: ReturnType<typeof fakePage> = fakePage(LOGIN, () => {
        t.wc.url = `${HOME}callback?code=DEMO`;
        return LOGIN;
      });
      t.domReady();
      await vi.waitFor(() => expect(t.page.loginPage()).toBe(LOGIN));
    });

    it('is known before the page has finished loading, so a slow picture hides nothing', async () => {
      const t = site(LOGIN);
      t.wc.loading = true;
      await t.open(LOGIN);
      expect(t.page.loginPage()).toBe(LOGIN);
      t.wc.url = `${HOME}callback?code=DEMO`;
      t.wc.loading = false;
      await vi.waitFor(() => expect(t.ran).toHaveLength(2));
      expect(t.page.loginPage()).toBe(LOGIN);
    });

    it('is looked for again after loading, for a form that a script draws', async () => {
      const drawn: string[] = [];
      const t = site();
      t.answers.current = () => drawn[0] ?? null;
      t.wc.loading = true;
      await t.open(LOGIN);
      expect(t.page.loginPage()).toBeNull();
      drawn.push(LOGIN);
      t.wc.loading = false;
      await vi.waitFor(() => expect(t.page.loginPage()).toBe(LOGIN));
    });

    it('stays that of the newer page when an older one answers late', async () => {
      const settle: Array<(url: string | null) => void> = [];
      const t = site();
      t.answers.current = () => new Promise((resolve) => settle.push(resolve));
      await t.open(HOME); // its first look is settle[0], the second one settle[1]
      await vi.waitFor(() => expect(settle).toHaveLength(2));
      await t.open(LOGIN);
      await vi.waitFor(() => expect(settle).toHaveLength(4));
      settle[2]!(LOGIN);
      await vi.waitFor(() => expect(t.page.loginPage()).toBe(LOGIN));
      settle[0]!(HOME);
      settle[1]!(HOME);
      settle[3]!(null);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(t.page.loginPage()).toBe(LOGIN);
    });

    it('is taken from an older page that answers late when the newer one has none', async () => {
      const settle: Array<(url: string | null) => void> = [];
      const t = site();
      t.answers.current = () => new Promise((resolve) => settle.push(resolve));
      await t.open(LOGIN);
      await t.open(`${HOME}callback`);
      await vi.waitFor(() => expect(settle).toHaveLength(4));
      for (const answer of settle.slice(1)) answer(null);
      settle[0]!(LOGIN);
      await vi.waitFor(() => expect(t.page.loginPage()).toBe(LOGIN));
    });

    it.each([SSO, 'http://sklep.pl/login', 'chrome-error://chromewebdata/', `${HOME}${'x'.repeat(9000)}`, '', 1, true, {}])('ignores the answer %j', async (answer) => {
      const t = fakePage(LOGIN, () => answer);
      t.domReady();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(t.ran).toHaveLength(2);
      expect(t.page.loginPage()).toBeNull();
    });
  });

  it.each(['snapshot', 'look', 'pointed'] as const)('%s gives up on a page that never stops loading, and runs nothing later', async (what) => {
    vi.useFakeTimers();
    try {
      const t = fakePage(HOME, () => '<html></html>');
      t.wc.loading = true;
      const reading = expect(t.page[what]('field')).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(21_000);
      await reading;
      t.wc.loading = false;
      await vi.advanceTimersByTimeAsync(5000);
      expect(t.ran).toEqual([]);
      // The page is read as usual once it has arrived.
      expect(await t.page.snapshot()).toMatchObject({ url: HOME });
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up a search on a page that never stops loading, and runs nothing later', async () => {
    vi.useFakeTimers();
    try {
      const t = fakePage(HOME);
      t.wc.loading = true;
      const searching = expect(t.page.search({ kind: 'url', url: HOME }, '.card', 5000)).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(8000);
      await searching;
      t.wc.loading = false;
      await vi.advanceTimersByTimeAsync(20_000);
      expect(t.ran).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives up a search on a page that has loaded and never answers', async () => {
    vi.useFakeTimers();
    try {
      const t = fakePage(HOME, () => new Promise(() => undefined));
      const over = vi.fn();
      void t.page.search({ kind: 'url', url: HOME }, '.card', 5000).catch(() => 'given up').then(over);
      await vi.advanceTimersByTimeAsync(7000);
      expect(over).toHaveBeenCalledTimes(1);
      expect(over.mock.calls[0]).not.toEqual(['results']);
    } finally {
      vi.useRealTimers();
    }
  });

  describe('what was pointed at', () => {
    it.each([null, 5, '', {}, { selector: 'input' }, 'x'.repeat(501)])('refuses the answer %j', async (answer) => {
      expect(await fakePage(HOME, () => answer).page.pointed('field')).toBeNull();
    });

    it('takes the address from the program and cleans it', async () => {
      const t = fakePage('https://sklep.pl/start?page=2&sid=DEMO&utm=x#DEMO', () => 'input[name="q"]');
      expect(await t.page.pointed('button')).toEqual({ selector: 'input[name="q"]', pageUrl: 'https://sklep.pl/start?page=2' });
      expect(t.ran).toEqual([`${t.wc.url} ${pageScripts.pointed('button')}`]);
    });
  });

  describe('begin', () => {
    const START = { kind: 'form', url: HOME, inputSelector: '#q', query: 'lcd' } as const;
    /** A page where the field is there while `field()` holds. */
    const searchable = (field: () => boolean, sent: () => void = () => undefined) => {
      const t = fakePage(HOME, (code) => {
        if (!code.includes('dispatchEvent')) return field() ? '#q' : null;
        if (field()) sent();
        return field();
      });
      const typed = (): string[] => t.ran.filter((r) => r.includes('dispatchEvent'));
      return { ...t, typed };
    };

    it('sends the phrase from the page the user pointed at, as it is', async () => {
      const t = searchable(() => true);
      t.wc.url = `${HOME}?sid=DEMO#menu`;
      await t.page.begin(START);
      expect(t.guard.load).not.toHaveBeenCalled();
      expect(t.typed()).toHaveLength(1);
      expect(t.typed()[0]).toMatch(/\("#q",null,"lcd"\)$/);
    });

    it('opens the page again when another one is shown, or the field is gone from it', async () => {
      const other = searchable(() => true);
      other.wc.url = `${HOME}szukaj?q=lcd`;
      other.guard.load.mockImplementation(async (url) => void (other.wc.url = url));
      await other.page.begin(START);
      expect(other.guard.load).toHaveBeenCalledWith(HOME);
      expect(other.typed()).toEqual([expect.stringMatching(/^https:\/\/sklep\.pl\/ /)]);

      let there = false;
      const gone = searchable(() => there);
      gone.guard.load.mockImplementation(async () => void (there = true));
      await gone.page.begin(START);
      expect(gone.guard.load).toHaveBeenCalledTimes(1);
    });

    it('waits for the page the search leads to', async () => {
      const t = searchable(() => true, () => {
        t.wc.loading = true;
        setTimeout(() => (t.wc.loading = false), 900);
      });
      const from = Date.now();
      await t.page.begin(START);
      expect(Date.now() - from).toBeGreaterThan(850);
    });

    it('does not wait for every picture of that page', async () => {
      const t: ReturnType<typeof searchable> = searchable(() => true, () => {
        t.wc.loading = true;
        setTimeout(() => t.domReady(), 100);
      });
      await t.page.begin(START);
      expect(t.wc.loading).toBe(true);
    });

    it.each<[string, (t: ReturnType<typeof fakePage>) => void]>([
      ['a refused address', (t) => (t.guard.refusedHost = () => 'obcy.pl')],
      ['a page outside the store', (t) => (t.wc.url = SSO)],
      ['a page that is gone', (t) => (t.wc.destroyed = true)],
    ])('fails on %s, now or later', async (_name, leave) => {
      const t: ReturnType<typeof searchable> = searchable(() => true, () => setTimeout(() => leave(t), 100));
      await expect(t.page.begin(START)).rejects.not.toBeInstanceOf(SearchFieldMissing);
      const ran = t.ran.length;
      await expect(t.page.snapshot()).rejects.toThrow();
      expect(t.ran).toHaveLength(ran);
    });

    it('reads nothing when the page wanted to leave the store later on, until the wizard does something else', async () => {
      const t = fakePage(HOME, (code) => (code === pageScripts.snapshot ? '<html></html>' : code.includes('dispatchEvent') ? true : '#q'));
      await t.page.begin(START);
      t.guard.refusedHost = () => 'obcy.pl';
      await expect(t.page.snapshot()).rejects.toThrow();
      expect(t.ran.some((r) => r.endsWith(pageScripts.snapshot))).toBe(false);
      await t.page.stopPick();
      const picking = t.page.pick();
      await t.page.stopPick();
      await picking;
      expect(await t.page.snapshot()).toMatchObject({ url: HOME });
    });

    it('says the field is missing only when the page opened without it', async () => {
      vi.useFakeTimers();
      try {
        const t = searchable(() => false);
        const missing = expect(t.page.begin(START)).rejects.toBeInstanceOf(SearchFieldMissing);
        await vi.advanceTimersByTimeAsync(11_000);
        await missing;
        t.guard.load.mockRejectedValue(new Error('net::ERR_CONNECTION_RESET'));
        await expect(t.page.begin(START)).rejects.not.toBeInstanceOf(SearchFieldMissing);
      } finally {
        vi.useRealTimers();
      }
    });

    it.each<[string, (t: ReturnType<typeof fakePage>) => void]>([
      ['never answers', (t) => t.guard.load.mockImplementation(() => new Promise(() => undefined))],
      ['never stops loading', (t) => t.guard.load.mockImplementation(async () => void (t.wc.loading = true))],
    ])('gives up on a page that %s, and types nothing into what arrives later', async (_name, hold) => {
      vi.useFakeTimers();
      try {
        const t = searchable(() => true);
        t.wc.url = `${HOME}inna`;
        hold(t);
        const beginning = expect(t.page.begin(START)).rejects.not.toBeInstanceOf(SearchFieldMissing);
        await vi.advanceTimersByTimeAsync(31_000);
        await beginning;
        // Stopped, so the next click on the page is not held back by it.
        expect(t.wc.stop).toHaveBeenCalledTimes(1);
        t.wc.url = HOME;
        await vi.advanceTimersByTimeAsync(20_000);
        expect(t.ran).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('leaves no listener behind, however it ends', async () => {
      const fine = searchable(() => true);
      await fine.page.begin(START);
      expect(fine.ready.size).toBe(0);
      const left: ReturnType<typeof searchable> = searchable(() => true, () => setTimeout(() => (left.wc.url = SSO), 100));
      await expect(left.page.begin(START)).rejects.toThrow();
      expect(left.ready.size).toBe(0);
    });
  });
});
