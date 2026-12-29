// @vitest-environment jsdom
// The page scripts run in the store page's isolated world; here they run on a test document through window.eval.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({}));
const { cleanObservation, createTeachPage, pageScripts, waitForCard } = await import('../../src/main/teachPage');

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
  run(pageScripts.stopWatch);
  run(pageScripts.highlight(null));
  document.body.innerHTML = '';
});

describe('watch / stopWatch', () => {
  it('gives the phrase and the field after typing and Enter', () => {
    document.body.innerHTML = '<header><div class="search"><input name="q" class="search-input"></div></header>';
    const input = document.querySelector('input')!;
    run(pageScripts.watch);
    type(input, 'bateria iphone');
    enter(input);
    const seen = run(pageScripts.stopWatch) as { query: string; pageUrl: string; inputSelector: string; submitSelector?: string };
    expect(seen.query).toBe('bateria iphone');
    expect(seen.pageUrl).toBe(location.href);
    expect(document.querySelectorAll(seen.inputSelector)).toHaveLength(1);
    expect(document.querySelector(seen.inputSelector)).toBe(input);
    expect(seen.submitSelector).toBeUndefined();
  });

  it('remembers the button that submitted the search', () => {
    document.body.innerHTML =
      '<form id="szukaj"><input type="search" id="fraza"><button type="submit" class="go">Szukaj</button></form>' +
      '<form><input type="text"><button type="submit" class="go">Inne</button></form>';
    const input = document.querySelector<HTMLInputElement>('#fraza')!;
    const button = document.querySelector<HTMLButtonElement>('#szukaj button')!;
    run(pageScripts.watch);
    type(input, 'lcd');
    button.click();
    const seen = run(pageScripts.stopWatch) as { query: string; inputSelector: string; submitSelector?: string };
    expect(seen.query).toBe('lcd');
    expect(document.querySelector(seen.inputSelector)).toBe(input);
    expect(seen.submitSelector).toBeDefined();
    expect(document.querySelectorAll(seen.submitSelector!)).toHaveLength(1);
    expect(document.querySelector(seen.submitSelector!)).toBe(button);
  });

  it('gives nothing for typing in a form with a password field', () => {
    document.body.innerHTML =
      '<form><input name="login" type="text"><input name="pass" type="password"><button>Zaloguj</button></form>';
    const [login, pass] = [...document.querySelectorAll('input')];
    run(pageScripts.watch);
    type(login!, 'jan@example.com');
    enter(login!);
    type(pass!, 'tajne-haslo');
    enter(pass!);
    document.querySelector('button')!.click();
    expect(run(pageScripts.stopWatch)).toBeNull();
  });

  it('never reads a password field, even outside a form', () => {
    document.body.innerHTML = '<input id="p" type="password"><input id="q" type="text">';
    const pass = document.querySelector<HTMLInputElement>('#p')!;
    run(pageScripts.watch);
    type(pass, 'tajne-haslo');
    enter(pass);
    expect(run(pageScripts.stopWatch)).toBeNull();

    run(pageScripts.watch);
    type(document.querySelector<HTMLInputElement>('#q')!, 'bateria');
    type(pass, 'tajne-haslo');
    enter(pass);
    const seen = run(pageScripts.stopWatch);
    expect(JSON.stringify(seen ?? null)).not.toContain('tajne-haslo');
  });

  it('ignores a field next to a password field when there is no form', () => {
    document.body.innerHTML = '<div class="login"><div><input id="u" type="text"></div><div><input type="password"></div><button>Zaloguj</button></div>';
    const user = document.querySelector<HTMLInputElement>('#u')!;
    run(pageScripts.watch);
    type(user, 'jan.kowalski');
    enter(user);
    document.querySelector('button')!.click();
    expect(run(pageScripts.stopWatch)).toBeNull();
  });

  it('records a search box that sits next to a login widget in the header', () => {
    document.body.innerHTML =
      '<header><div class="top">' +
      '<form class="szukaj"><input name="q" placeholder="Szukaj produktu"><button type="submit">Szukaj</button></form>' +
      '<div class="login"><input id="u" type="text"><input type="password"><button>Zaloguj</button></div>' +
      '</div></header>';
    const search = document.querySelector<HTMLInputElement>('input[name="q"]')!;
    run(pageScripts.watch);
    type(search, 'bateria');
    enter(search);
    const seen = run(pageScripts.stopWatch) as { query: string; inputSelector: string } | null;
    expect(seen?.query).toBe('bateria');
    expect(document.querySelector(seen!.inputSelector)).toBe(search);
  });

  it('every way a field looks like a search box exempts it from the nearby-password rule', () => {
    const near = (field: string) => `<div><div>${field}<input type="password"></div></div>`;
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
      document.body.innerHTML = near(field);
      const input = document.querySelector<HTMLInputElement>('input:not([type=password])')!;
      run(pageScripts.watch);
      type(input, 'lcd');
      enter(input);
      expect((run(pageScripts.stopWatch) as { query: string } | null)?.query, field).toBe('lcd');
    }
  });

  it('still skips a search box inside a form that has a password field', () => {
    document.body.innerHTML = '<form><input type="search" name="q"><input type="password"></form>';
    const input = document.querySelector<HTMLInputElement>('input[name="q"]')!;
    run(pageScripts.watch);
    type(input, 'lcd');
    enter(input);
    expect(run(pageScripts.stopWatch)).toBeNull();
  });

  it('ignores account fields such as e-mail', () => {
    document.body.innerHTML = '<input type="email" id="m"><input type="text" autocomplete="username" id="u">';
    run(pageScripts.watch);
    for (const id of ['m', 'u']) {
      const f = document.getElementById(id) as HTMLInputElement;
      type(f, 'jan@example.com');
      enter(f);
    }
    expect(run(pageScripts.stopWatch)).toBeNull();
  });

  it('stops listening after stopWatch and can watch again', () => {
    document.body.innerHTML = '<input id="q">';
    const input = document.querySelector('input')!;
    run(pageScripts.watch);
    run(pageScripts.stopWatch);
    type(input, 'lcd');
    enter(input);
    expect(run(pageScripts.stopWatch)).toBeNull();
    run(pageScripts.watch);
    run(pageScripts.watch); // a second watch does not add a second set of listeners
    type(input, 'ekran');
    enter(input);
    expect((run(pageScripts.peekWatch) as { query: string }).query).toBe('ekran');
    expect((run(pageScripts.stopWatch) as { query: string }).query).toBe('ekran');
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
  it('keeps an observation only with the expected shape', () => {
    const ok = { query: 'lcd', pageUrl: 'https://sklep.pl/', inputSelector: 'input[name="q"]' };
    expect(cleanObservation(ok)).toEqual(ok);
    expect(cleanObservation({ ...ok, submitSelector: 'button', extra: 1 })).toEqual({ ...ok, submitSelector: 'button' });
    for (const bad of [null, 'x', { ...ok, query: '' }, { ...ok, query: 'x'.repeat(201) }, { ...ok, inputSelector: 5 }, { ...ok, submitSelector: {} }]) {
      expect(cleanObservation(bad)).toBeNull();
    }
  });

  it('shortens a long start page to what a saved store may hold', () => {
    const ok = { query: 'lcd', pageUrl: `https://sklep.pl/start?utm=${'x'.repeat(900)}`, inputSelector: 'input[name="q"]' };
    expect(cleanObservation(ok)).toEqual({ ...ok, pageUrl: 'https://sklep.pl/start' });
    expect(cleanObservation({ ...ok, pageUrl: 'https://jan:DEMO@sklep.pl/start?sid=DEMO&page=2#DEMO' })).toEqual({ ...ok, pageUrl: 'https://sklep.pl/start?page=2' });
    expect(cleanObservation({ ...ok, pageUrl: 'nie adres' })).toBeNull();
    expect(cleanObservation({ ...ok, pageUrl: `not an address ${'x'.repeat(600)}` })).toBeNull();
    expect(cleanObservation({ ...ok, pageUrl: 'x'.repeat(5000) })).toBeNull();
  });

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
    const listeners = new Map<string, () => void>();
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
      isLoading: () => wc.loading,
      isLoadingMainFrame: () => wc.loading,
      isDestroyed: () => wc.destroyed,
      on: (event: string, cb: () => void) => void listeners.set(event, cb),
      once: () => undefined,
      off: (event: string) => void listeners.delete(event),
      executeJavaScript: (code: string) => run(code),
      executeJavaScriptInIsolatedWorld: (_world: number, [{ code }]: [{ code: string }]) => run(code),
    };
    const guard = { load: vi.fn(async (_url: string): Promise<void> => undefined), refusedHost: (): string | null => null };
    const page = createTeachPage(wc as unknown as Electron.WebContents, HOME, guard);
    return { wc, ran, guard, page, emit: (event: string) => listeners.get(event)?.() };
  }

  it.each([SSO, 'https://sklep.pl.example/', 'http://sklep.pl/', '', 'about:blank'])('runs nothing on %j', async (url) => {
    const t = fakePage(url);
    await expect(t.page.snapshot()).rejects.toThrow();
    await t.page.highlight({ card: '.card', fields: [] });
    await t.page.highlight(null);
    const picking = t.page.pick();
    await t.page.watchSearch();
    t.emit('dom-ready');
    expect(await t.page.search({ kind: 'url', url: `${HOME}szukaj` }, '.card', 250)).toBe('nothing');
    expect(await t.page.search({ kind: 'url', url: `${HOME}szukaj` }, '.card', 250, { settleMs: 50 })).toBe('nothing');
    expect(await t.page.stopWatch()).toBeNull();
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
});
