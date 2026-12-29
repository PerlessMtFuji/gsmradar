// What the pages of a store may do in the program's windows, tried on a real Electron with faked stores.
import { BrowserWindow } from 'electron';
import type { StoreAdapter } from '../core/adapter';
import { runStoreSearch } from '../core/runner';
import type { StoreStatus } from '../shared/types';
import { createElectronDriver, parseHtml } from './electronDriver';
import { type CheckTools, page, redirect, scenario, sleep } from './securityCheck';
import { openStoreWindow, revealSearchWindow } from './storeWindows';

export const HOME = 'https://sklep.test/';
const TITLE = 'sklep.test — Sklep';
const FOREIGN = 'obcy.test';
export const CANCEL = 'Anuluj';
export const IN_BROWSER = 'Otwórz w mojej przeglądarce';
export const ALLOW = 'Zezwól w tym oknie';
/** Long enough for a page to go where it should not. */
export const SETTLE_MS = 400;

export const question = (host: string): string =>
  `Strona hurtowni Sklep chce przejść do ${host}. Wpisuj tam hasło tylko wtedy, gdy znasz ten adres.`;
export const moved = (host: string): string => `hurtownia przeniosła się na inny adres: ${host}`;
const movedStatus = (host: string): StoreStatus => ({ kind: 'error', message: moved(host) });

/** What shows a page: a window, or a view in one. */
export type Shown = Pick<BrowserWindow, 'webContents'>;

export const run = (win: Shown, code: string): Promise<unknown> => win.webContents.mainFrame.executeJavaScript(code, true);
/** Clicks an element of the page once it is there: a page counts as open before all of it has been read. */
export const click = (win: Shown, selector: string): Promise<unknown> =>
  run(
    win,
    `new Promise((done) => {
      const look = () => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return setTimeout(look, 20);
        el.click();
        done();
      };
      look();
    })`,
  );
/** The user presses the mouse on an empty spot of the page. A real input event: no script in a page can make one. */
export async function press(win: Shown): Promise<void> {
  for (const type of ['mouseDown', 'mouseUp'] as const) win.webContents.sendInputEvent({ type, x: 900, y: 600, button: 'left', clickCount: 1 });
  await sleep(50);
}
/** The text of the page; null when the page went away before it answered (that answer never comes). */
export const textOf = (win: Shown): Promise<unknown> =>
  Promise.race([run(win, 'document.body ? document.body.innerText.trim() : ""').catch(() => null), sleep(500).then(() => null)]);

/** The store's own window, once its page is there. */
async function opened(t: CheckTools, store = t.store(), title = TITLE): Promise<BrowserWindow> {
  const win = openStoreWindow(store);
  await t.until(`okno „${title}”`, () => win.getTitle() === title && !win.webContents.isLoading());
  t.equal('okno jest widoczne', win.isVisible(), true);
  return win;
}

/** `act` makes the page want to go to `host`: the user is asked, says no, and the page stays where it was. */
async function staysAfterNo(t: CheckTools, win: BrowserWindow, host: string, act: () => Promise<unknown>): Promise<void> {
  const [before, address, title] = [t.questions.length, win.webContents.getURL(), win.getTitle()];
  // After an earlier answer only somebody using the page brings the next question.
  if (before > 0) await press(win);
  await act();
  await t.until(`pytanie o ${host}`, () => t.questions.length > before);
  await sleep(SETTLE_MS);
  t.equal(`żądania do ${host}`, t.requestsTo(host), []);
  t.equal('pytanie', t.questions.slice(before), [
    { message: question(host), buttons: [CANCEL, IN_BROWSER, ALLOW], byDefault: CANCEL, onEsc: CANCEL },
  ]);
  t.equal('adres okna', win.webContents.getURL(), address);
  t.equal('tytuł okna', win.getTitle(), title);
}

/** A search in a hidden window, as the program runs it; nobody is asked anything. */
export async function searched(t: CheckTools, store: StoreAdapter): Promise<{ status: StoreStatus | undefined; window: BrowserWindow }> {
  const asked = t.questions.length;
  const driver = createElectronDriver(store);
  const outcome = await runStoreSearch(store, 'lcd', driver, { timeoutMs: 8000, signal: new AbortController().signal, parse: parseHtml });
  t.equal('pytania przy ukrytym oknie', t.questions.length, asked);
  return { status: outcome?.status, window: driver.window };
}

scenario('odnosnik', async (t) => {
  t.site('sklep.test', (url) => page(url.pathname === '/' ? `<a id="obcy" href="https://${FOREIGN}/x">x</a> <a id="swoj" href="/dalej">y</a>` : 'dalej'));
  const win = await opened(t);
  await staysAfterNo(t, win, FOREIGN, () => click(win, '#obcy'));

  t.onQuestion(() => IN_BROWSER);
  await press(win);
  await click(win, '#obcy');
  await t.until('przeglądarka użytkownika', () => t.inBrowser.length > 0);
  await sleep(SETTLE_MS);
  t.equal('otwarte w przeglądarce', t.inBrowser, [`https://${FOREIGN}/x`]);
  t.equal('żądania obcego', t.requestsTo(FOREIGN), []);

  await click(win, '#swoj');
  await t.until('strona sklepu', () => win.webContents.getURL() === `${HOME}dalej`);
  t.equal('pytania', t.questions.length, 2);
});

scenario('formularz', async (t) => {
  const form = (id: string, action: string): string =>
    `<form id="${id}" method="post" action="${action}"><input type="password" name="haslo" value="PROBA"><button>Zaloguj</button></form>`;
  t.site('sklep.test', (url) => page(url.pathname === '/' ? form('obcy', `https://${FOREIGN}/login`) + form('swoj', '/konto') : 'konto'));
  const win = await opened(t);
  await staysAfterNo(t, win, FOREIGN, () => click(win, '#obcy button'));
  await click(win, '#swoj button');
  await t.until('konto w sklepie', () => win.webContents.getURL() === `${HOME}konto`);
  t.equal('wysłany formularz', t.requests.filter((r) => r.method === 'POST').map((r) => [r.url, r.body]), [[`${HOME}konto`, 'haslo=PROBA']]);
});

scenario('location', async (t) => {
  t.site('sklep.test', (url) => page(url.pathname === '/' ? 'sklep' : `<script>location.href = 'https://${FOREIGN}/x'</script>`));
  const win = await opened(t);
  await staysAfterNo(t, win, FOREIGN, () => run(win, `location.href = 'https://${FOREIGN}/x'`));
  await staysAfterNo(t, win, FOREIGN, () => run(win, `location.replace('https://${FOREIGN}/x')`));
  // A page that is nothing but such a script: the search says why it found nothing.
  t.equal('wynik szukania', (await searched(t, t.store())).status, movedStatus(FOREIGN));
  t.equal('żądania obcego', t.requestsTo(FOREIGN), []);
});

scenario('nowe-okno', async (t) => {
  const link = (id: string, href: string): string => `<a id="${id}" target="_blank" href="${href}">x</a>`;
  t.site('sklep.test', (url) => page(url.pathname === '/' ? link('obcy', `https://${FOREIGN}/x`) + link('swoj', '/faktura') : 'faktura'));
  const win = await opened(t);
  await staysAfterNo(t, win, FOREIGN, () => click(win, '#obcy'));
  await staysAfterNo(t, win, FOREIGN, () => run(win, `void window.open('https://${FOREIGN}/x')`));
  await click(win, '#swoj');
  await t.until('faktura w tym samym oknie', () => win.webContents.getURL() === `${HOME}faktura`);
  t.equal('liczba okien', BrowserWindow.getAllWindows().length, 1);
});

scenario('przekierowanie', async (t) => {
  let challenge = false;
  t.site('sklep.test', (url) => {
    if (url.pathname === '/stary') return redirect('/nowy');
    if (url.pathname === '/szukaj' && challenge) return page(`<form id="challenge-form"></form><a id="obcy" href="https://${FOREIGN}/x">x</a>`);
    return url.pathname === '/nowy' ? page('nowy') : redirect(`https://${FOREIGN}${url.pathname}`);
  });
  // The first page of the window: there is nothing behind the question, so the window itself gives the reason.
  const win = openStoreWindow(t.store());
  await staysAfterNo(t, win, FOREIGN, async () => undefined);
  t.equal('tytuł bez strony', win.getTitle(), 'Sklep');
  await t.until('powód w oknie', async () => (await textOf(win)) === `Sklep: ${moved(FOREIGN)}`);

  openStoreWindow(t.store(), `${HOME}stary`);
  await t.until('przekierowanie w sklepie', () => win.webContents.getURL() === `${HOME}nowy` && win.getTitle() === TITLE);
  await staysAfterNo(t, win, FOREIGN, () => run(win, `location.href = '/stad'`));

  t.equal('wynik szukania', (await searched(t, t.store())).status, movedStatus(FOREIGN));
  challenge = true;
  const { status, window: hidden } = await searched(t, t.store());
  t.equal('weryfikacja', status, { kind: 'challenge' });
  t.offScreen(hidden);
  revealSearchWindow(t.store(), hidden);
  t.equal('tytuł weryfikacji', hidden.getTitle(), `${TITLE} — weryfikacja`);
  await staysAfterNo(t, hidden, FOREIGN, () => click(hidden, '#obcy'));
});

scenario('spadek-na-http', async (t) => {
  t.site('sklep.test', (url) => {
    if (url.pathname === '/') return url.protocol === 'https:' ? redirect('http://sklep.test/start') : page('jawna');
    if (url.pathname === '/awaria') return Response.error();
    return page('<a id="jawny" href="http://sklep.test/dalej">x</a> <a id="awaria" href="http://sklep.test/awaria">y</a>');
  });
  const win = openStoreWindow(t.store());
  await t.until('strona po https', () => win.webContents.getURL() === `${HOME}start` && win.getTitle() === TITLE);
  await click(win, '#jawny');
  await t.until('odnośnik po https', () => win.webContents.getURL() === `${HOME}dalej`);

  // Nothing answers over https: the window says so instead of staying white.
  await click(win, '#awaria');
  await t.until('powód zamiast białej strony', async () => String(await textOf(win)).startsWith('Sklep: nie udało się otworzyć strony'));
  t.equal('tytuł bez strony', win.getTitle(), 'Sklep');

  // A store that always goes back to http ends with a reason, in its window and in a search.
  let n = 0;
  t.site('petla.test', (url) => {
    // The address may stay the same or change every time, and the loop may go through pages that do arrive.
    const next = `http://petla.test${url.pathname}${url.search ? `?n=${++n}` : ''}`;
    return url.pathname === '/skrypt' ? page(`<script>location.href = '${next}'</script>`) : redirect(next);
  });
  const home = 'https://petla.test/';
  for (const path of ['', '?n=0', 'skrypt', 'skrypt?n=0']) {
    const looping = t.store({ id: `petla ${path}`, homeUrl: home, startSearch: () => ({ kind: 'url', url: home + path }) });
    const blank = openStoreWindow(looping, home + path);
    await t.until(`powód w oknie (/${path})`, async () => (await textOf(blank)) === `Sklep: ${moved('petla.test')}`);
    t.equal('tytuł okna', blank.getTitle(), path.startsWith('skrypt') ? 'petla.test — Sklep' : 'Sklep');
    t.equal(`wynik szukania (/${path})`, (await searched(t, looping)).status, movedStatus('petla.test'));
  }
  const count = t.requestsTo('petla.test').length;
  await sleep(SETTLE_MS);
  t.equal('koniec pętli', t.requestsTo('petla.test').length, count);
  t.equal('żądania http', t.requests.filter((r) => !r.url.startsWith('https:')), []);
  t.equal('pytania', t.questions, []);
});

scenario('podobna-domena', async (t) => {
  const alike = { 'https://sklep.test.obcy.test/': 'sklep.test.obcy.test', 'https://esklep.test/': 'esklep.test', 'https://skłep.test/': 'xn--skep-11a.test' };
  t.site('sklep.test', () => page(Object.keys(alike).map((href, i) => `<a id="a${i}" href="${href}">sklep.test</a>`).join(' ')));
  const win = await opened(t);
  for (const [i, host] of Object.values(alike).entries()) await staysAfterNo(t, win, host, () => click(win, `#a${i}`));
  await staysAfterNo(t, win, 'obcy.test', () => run(win, `location.href = 'https://sklep.test@obcy.test/'`));
});

scenario('sso-po-zgodzie', async (t) => {
  const SSO = 'konto.test';
  t.site('sklep.test', (url) =>
    url.pathname === '/logowanie' || url.pathname === '/szukaj'
      ? redirect(`https://${SSO}/login?powrot=${url.pathname}`)
      : page(url.pathname === '/' ? '<a id="zaloguj" href="/logowanie">Zaloguj</a>' : 'zalogowany'),
  );
  t.site(SSO, (url) =>
    url.pathname === '/login'
      ? page(`<form method="post" action="/sprawdz"><button>OK</button></form><a id="port" href="https://${SSO}:8443/">x</a><b class="produkt">x</b>`, TITLE)
      : redirect(`${HOME}konto?code=PROBA`),
  );
  const win = await opened(t);
  await staysAfterNo(t, win, SSO, () => click(win, '#zaloguj'));
  t.equal('szukanie przed zgodą', (await searched(t, t.store())).status, movedStatus(SSO));
  t.equal('żądania przed zgodą', t.requestsTo(SSO), []);

  let atQuestion = -1;
  t.onQuestion(() => {
    atQuestion = t.requestsTo(SSO).length;
    return ALLOW;
  });
  await press(win);
  await click(win, '#zaloguj');
  await t.until('strona logowania', () => win.webContents.getURL().startsWith(`https://${SSO}/login`) && !win.webContents.isLoading());
  t.equal('żądania w chwili pytania', atQuestion, 0);
  // The page calls itself the store; the title still says whose it is.
  t.equal('tytuł okna', win.getTitle(), `${SSO} — Sklep`);
  await run(win, `document.title = ${JSON.stringify(TITLE)}`);
  await sleep(SETTLE_MS);
  t.equal('tytuł po zmianie przez stronę', win.getTitle(), `${SSO} — Sklep`);

  t.onQuestion(() => CANCEL);
  await staysAfterNo(t, win, `${SSO}:8443`, () => click(win, '#port'));
  const asked = t.questions.length;
  await click(win, 'button');
  await t.until('powrót do sklepu', () => win.webContents.getURL() === `${HOME}konto?code=PROBA` && win.getTitle() === TITLE);
  // The consent holds for the store's searches too, and for no other store.
  const { status } = await searched(t, t.store());
  t.equal('szukanie po zgodzie', status, { kind: 'error', message: 'nie rozpoznano strony' });
  t.equal('inna hurtownia', (await searched(t, t.store({ id: 'inna' }))).status, movedStatus(SSO));
  t.equal('pytania po zgodzie', t.questions.length, asked);
});

scenario('okno-przy-szukaniu', async (t) => {
  t.site('sklep.test', (url) =>
    page(url.pathname === '/szukaj' ? `<a class="produkt" href="/p/1">LCD</a><script>window.open('/promocja')</script>` : 'promocja'),
  );
  const price = { amount: 1, currency: 'PLN', vatMode: 'brutto', text: '1 zł' } as const;
  const store = t.store({
    extract: (doc) =>
      [...doc.querySelectorAll('.produkt')].map((el) => ({ storeId: 'sklep', title: el.textContent ?? '', price, availabilityText: '', inStock: null, url: `${HOME}p/1` })),
  });
  // The shop's own pop-up must not take the results away before they are read.
  t.equal('wynik szukania', (await searched(t, store)).status, { kind: 'ok', count: 1, guest: false });
  await sleep(SETTLE_MS);
  t.equal('żądania', t.requests.map((r) => r.url), [`${HOME}szukaj?q=lcd`]);
});

scenario('pytanie-raz', async (t) => {
  t.site('sklep.test', () => page('<a id="zaloguj" href="https://konto.test/">Zaloguj</a>'));
  const win = await opened(t);
  // Refused once, the page may try as often and with as many addresses as it likes.
  for (let i = 0; i < 20; i += 1) {
    await run(win, `location.href = 'https://s${i}.obcy.test/'; void window.open('https://o${i}.obcy.test/')`);
    await sleep(50);
  }
  t.equal('pytania nachalnej strony', t.questions.length, 1);
  // Cancelled by mistake, the login link still works: every click on it asks again.
  for (const count of [2, 3]) {
    await press(win);
    await click(win, '#zaloguj');
    await t.until(`pytanie po kliknięciu (${count})`, () => t.questions.length === count);
    t.equal('pytanie', t.questions.at(-1)?.message, question('konto.test'));
    await sleep(SETTLE_MS);
  }
  t.equal('liczba pytań', t.questions.length, 3);
  t.equal('żądania poza sklep', t.requests.filter((r) => r.host !== 'sklep.test'), []);
});
