// What the pages of a store may do in the program's windows, tried on a real Electron with faked stores.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { app, BaseWindow, BrowserWindow, Menu, session, type WebContentsView, type WebFrameMain } from 'electron';
import type { StoreAdapter } from '../core/adapter';
import { createStoreRegistry } from '../core/recipeStore';
import { runStoreSearch } from '../core/runner';
import { createThumbRegistry, THUMB_MAX_BYTES } from '../core/thumbnails';
import { DEFAULT_SETTINGS, type StoreStatus, type StoreUpdate } from '../shared/types';
import { MSG_DIAGNOSTICS_WARNING } from '../core/teachFlow';
import { ownAddress, showOwnPage } from './appPages';
import { clearDiagnostics, countDiagnostics, dropOldLogLines, logTimeout } from './diagnostics';
import { createElectronDriver, parseHtml } from './electronDriver';
import { cookieState } from './encryptCookies';
import { createMainWindow, registerIpc, startUpdates } from './mainWindow';
import { createProgramCleaner } from './programCleaner';
import { prepareSavedSessions } from './savedSessions';
import { createSearchSession, type SearchSession } from './searchSession';
import { answered, type CheckTools, page, type Question, redirect, scenario, sleep } from './securityCheck';
import { dataFile, loadSettings, readJson, saveSettings } from './settings';
import type { StoreCleaner } from './storeCleaner';
import { createSearchDriver, openStoreWindow, revealSearchWindow, storeWindowOptions } from './storeWindows';
import { serveThumbnails } from './thumbnails';
import { noUpdates } from './updater';

export const HOME = 'https://sklep.test/';
const TITLE = 'sklep.test — Sklep';
const FOREIGN = 'obcy.test';
export const CANCEL = 'Anuluj';
export const IN_BROWSER = 'Otwórz w mojej przeglądarce';
export const ALLOW = 'Zezwól w tym oknie';
export const SAVE = 'Zapisz';
/** Long enough for a page to go where it should not. */
export const SETTLE_MS = 400;

export const question = (host: string): string =>
  `Strona hurtowni Sklep chce przejść do ${host}. Wpisuj tam hasło tylko wtedy, gdy znasz ten adres.`;
export const moved = (host: string): string => `hurtownia przeniosła się na inny adres: ${host}`;
const movedStatus = (host: string): StoreStatus => ({ kind: 'error', message: moved(host) });

/** What shows a page: a window, or a view in one. */
export type Shown = Pick<BrowserWindow, 'webContents'>;

/** The answer of a script in the page; fails, naming `what`, when none comes. */
export const run = (win: Shown, code: string, what = `skrypt ${code.replace(/\s+/g, ' ').slice(0, 80)}`): Promise<unknown> =>
  answered(what, win.webContents.mainFrame.executeJavaScript(code, true));
/** The page takes itself to `url`; it may be gone before it could answer. */
export const goTo = (win: Shown, url: string): void => void run(win, `location.href = ${JSON.stringify(url)}`).catch(() => undefined);
/** Clicks an element of the page once it is there: a page counts as open before all of it has been read. */
export async function click(win: Shown, selector: string): Promise<void> {
  const wc = win.webContents;
  let left = (): void => undefined;
  // The page the click leads to may come before the answer, which then never does.
  const another = new Promise<void>((resolve) => (left = resolve));
  wc.once('did-navigate', left);
  const clicked = run(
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
    `kliknięcie ${selector}`,
  );
  try {
    await Promise.race([clicked, another]);
  } finally {
    if (!wc.isDestroyed()) wc.off('did-navigate', left);
  }
}
/** The user presses the mouse on an empty spot of the page. A real input event: no script in a page can make one. */
export async function press(win: Shown): Promise<void> {
  for (const type of ['mouseDown', 'mouseUp'] as const) win.webContents.sendInputEvent({ type, x: 900, y: 600, button: 'left', clickCount: 1 });
  await sleep(50);
}
/** The text of the page; null when the page went away before it answered (that answer never comes). */
export const textOf = (win: Shown): Promise<unknown> =>
  Promise.race([run(win, 'document.body ? document.body.innerText.trim() : ""').catch(() => null), sleep(500).then(() => null)]);

/** The diagnostics folder of this check: its own, in the throw-away profile. */
const diagnosticsFolder = (): string => join(app.getPath('documents'), 'GSMRadar', 'diagnostyka');
/** The files there, by name. */
export function diagnosticFiles(t: CheckTools): Map<string, string> {
  t.equal('folder diagnostyki w profilu próby', diagnosticsFolder().startsWith(t.profile), true);
  mkdirSync(diagnosticsFolder(), { recursive: true });
  return new Map(readdirSync(diagnosticsFolder()).sort().map((name) => [name, readFileSync(join(diagnosticsFolder(), name), 'utf8')]));
}
/** The question before a page of `host` is saved. */
export function checkPreview(t: CheckTools, q: Question | undefined, host: string): void {
  t.equal('pytanie o zapis', q && [q.message.startsWith(`${MSG_DIAGNOSTICS_WARNING} Strona: ${host}\nElementy: `), q.buttons, q.onEsc], [true, [SAVE, 'Zapisz bez nazw', 'Pokaż całość', CANCEL], CANCEL]);
}

/** What `make` makes, and a way to choose from the menu it got: Electron does not give a window's menu back. */
function withMenu<T>(make: () => T): { made: T; choose(label: string): void } {
  let menu: Menu | undefined;
  const build = Menu.buildFromTemplate;
  Menu.buildFromTemplate = (template) => (menu = build.call(Menu, template));
  const made = make();
  Menu.buildFromTemplate = build;
  return { made, choose: (label) => menu!.items.find((item) => item.label === label)!.click() };
}

/** The store's own window, once its page is there. */
export async function opened(t: CheckTools, store = t.store(), title = TITLE): Promise<BrowserWindow> {
  const win = openStoreWindow(store)!;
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

/** What a login leaves in a session, and how a page that has it writes it down again and again while it is open. */
export const LOGGED_IN = 'sesja=PROBA|PROBA';
export const LOGGED_OUT = '|';
export const keepLogin = `<script>setInterval(() => {
  document.cookie = 'sesja=PROBA; max-age=99999';
  localStorage.setItem('sesja', 'PROBA');
}, 5)</script>`;
/** The login a page of the store sees. */
export const loginSeen = (win: Shown): Promise<unknown> => run(win, `document.cookie + '|' + (localStorage.getItem('sesja') ?? '')`);
/** Whether the disk has a session of the store, and the stores still to be cleared. */
export const sessionFolder = (id: string): boolean => existsSync(join(app.getPath('sessionData'), 'Partitions', `store-${id}`));
export const pendingClears = (): unknown => readJson(dataFile('pending-clears.json'));

/** Another store, which nothing done to the first one may touch. */
export const otherStore = (t: CheckTools): StoreAdapter =>
  t.store({ id: 'inna', name: 'Inna', homeUrl: 'https://inna.test/', startSearch: () => ({ kind: 'url', url: 'https://inna.test/szukaj' }) });
export const OTHER_TITLE = 'inna.test — Inna';

/** The program's cleaner and its searches in these stores, connected as main.ts does it; `updates` is what the window gets. */
export function searching(stores: StoreAdapter[]): { cleaner: StoreCleaner; search: SearchSession; updates: StoreUpdate[] } {
  const updates: StoreUpdate[] = [];
  const search = createSearchSession({
    getAdapters: () => stores,
    makeDriver: (id) => createSearchDriver(stores.find((s) => s.id === id)!),
    parse: parseHtml,
    getSettings: () => ({ ...DEFAULT_SETTINGS, enabledStores: stores.map((s) => s.id) }),
    emit: (update) => void updates.push(update),
  });
  return { cleaner: createProgramCleaner((id, reason) => search.cancel(id, reason)), search, updates };
}

/** The store's own window on a page that keeps the login, once it is in the session. */
export async function logIn(t: CheckTools, store: StoreAdapter, title?: string): Promise<BrowserWindow> {
  const win = await opened(t, store, title);
  openStoreWindow(store, `${store.homeUrl}konto`);
  await t.until('zalogowanie', async () => win.webContents.getURL().endsWith('/konto') && (await loginSeen(win)) === LOGGED_IN);
  return win;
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
  const win = openStoreWindow(t.store())!;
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
  const win = openStoreWindow(t.store())!;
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
    const blank = openStoreWindow(looping, home + path)!;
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
  // The consent holds for the store's searches too, and for no other store. They read nothing there, not even what looks like
  // a product: the user has to log in.
  const { status } = await searched(t, t.store());
  t.equal('szukanie po zgodzie', status, { kind: 'login' });
  t.equal('inna hurtownia', (await searched(t, t.store({ id: 'inna' }))).status, movedStatus(SSO));
  t.equal('pytania po zgodzie', t.questions.length, asked);
});

scenario('automat-poza-sklepem', async (t) => {
  const SSO = 'konto.test';
  const RESULTS = `${HOME}wyniki?q=lcd`;
  const FORM = '<form action="/wyniki"><input id="q" name="q"><button id="szukaj">Szukaj</button></form>';
  // Tells the shop's test of everything a script of the program could do in the page.
  const trap = `<script>
    const tell = (what) => void fetch('/slad?' + what);
    const find = document.querySelector.bind(document);
    document.querySelector = (selector) => (tell('pytanie'), find(selector));
    Object.defineProperty(document.documentElement, 'outerHTML', { get: () => (tell('odczyt'), '') });
    for (const type of ['input', 'change', 'submit']) addEventListener(type, () => tell(type), true);
  </script>`;
  let way: 'redirect' | 'script' | 'later' = 'redirect';
  let returns = false;
  t.site('sklep.test', (url) => {
    if (url.pathname === '/') return page(`<a id="zaloguj" href="https://${SSO}/login">Zaloguj</a>`);
    if (url.pathname === '/wyniki') return page('<b class="produkt">LCD</b>');
    if (url.searchParams.has('zalogowany')) return page(FORM);
    const leave = `location.href = 'https://${SSO}/login'`;
    if (way === 'redirect') return redirect(`https://${SSO}/login`);
    // The field is there, and the page goes away while it loads or as soon as it has loaded.
    return page(`${way === 'script' ? FORM : ''}<script>${way === 'script' ? leave : `onload = () => { ${leave} }`}</script>`);
  });
  t.site(SSO, (url) =>
    url.pathname === '/login'
      ? page(`${trap}${FORM}<b class="produkt">x</b>${returns ? `<script>setTimeout(() => { location.href = '${HOME}szukaj?zalogowany' }, 300)</script>` : ''}`)
      : page('x'),
  );
  t.onQuestion(() => ALLOW);
  const win = await opened(t);
  await click(win, '#zaloguj');
  await t.until('strona logowania', () => win.webContents.getURL() === `https://${SSO}/login` && !win.webContents.isLoading());
  const traces = (): string[] => t.requestsTo(SSO).filter((r) => !r.url.endsWith('/login')).map((r) => r.url);
  // The trap works: a script in the page does leave a trace.
  await run(win, `document.querySelector('#q').dispatchEvent(new Event('input', { bubbles: true })); void document.documentElement.outerHTML`);
  await t.until('ślady pułapki', () => ['pytanie', 'input', 'odczyt'].every((what) => traces().includes(`https://${SSO}/slad?${what}`)));
  const own = traces().length;

  const byForm = t.store({ startSearch: (query) => ({ kind: 'form', url: `${HOME}szukaj`, inputSelector: '#q', submitSelector: '#szukaj', query }) });
  for (way of ['redirect', 'script', 'later'] as const) {
    for (const [kind, store] of [['pole', byForm], ['adres', t.store()]] as const) {
      const visits = t.requestsTo(SSO).length;
      t.equal(`szukanie (${way}, ${kind})`, (await searched(t, store)).status, { kind: 'login' });
      t.equal(`wejście na logowanie (${way}, ${kind})`, t.requestsTo(SSO).length, visits + 1);
    }
  }
  await sleep(SETTLE_MS);
  t.equal('ślady automatu poza sklepem', traces().slice(own), []);
  t.equal('fraza poza sklepem', t.requestsTo(SSO).filter((r) => /lcd/i.test(r.url + r.body)), []);
  t.equal('wysłane wyszukiwania', t.requests.filter((r) => r.url === RESULTS), []);

  // A login that is still valid sends the page back by itself, and the search goes on in the store.
  returns = true;
  way = 'redirect';
  await searched(t, byForm);
  t.equal('szukanie po powrocie do sklepu', t.requests.filter((r) => r.url === RESULTS).length, 1);
  t.equal('ślady automatu po powrocie', traces().slice(own), []);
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

scenario('strona-nie-odpowiada', async (t) => {
  const LIMIT_MS = 3000;
  const price = { amount: 1, currency: 'PLN', vatMode: 'brutto', text: '1 zł' } as const;
  const shop = (id: string, over: Partial<StoreAdapter> = {}): StoreAdapter =>
    t.store({
      id,
      homeUrl: `https://${id}.test/`,
      startSearch: () => ({ kind: 'url', url: `https://${id}.test/szukaj` }),
      extract: () => [{ storeId: id, title: 'lcd', price, availabilityText: '', inStock: null, url: `https://${id}.test/p/1` }],
      ...over,
    });
  const PRODUCT = '<a class="produkt" href="/p/1">LCD</a>';
  // Busy for ever, once the search has found nothing on it: no question gets an answer any more.
  t.site('zawieszona.test', () => page('<script>onload = () => setTimeout(() => { for (;;); }, 50)</script>'));
  t.site('sprawna.test', () => page(PRODUCT));
  const never = new Promise<Response>(() => undefined);
  t.site('obraz.test', (url) => (url.pathname === '/szukaj' ? page(`${PRODUCT}<img src="/wolny.png">`) : never));
  // Its start page shows products too while the results are on their way, but not the ones that were searched for.
  const offers = `<script>onsubmit = () => setTimeout(() => document.body.insertAdjacentHTML('beforeend', '${PRODUCT}'), 1000)</script>`;
  t.site('wolna.test', (url) => (url.pathname === '/' ? page(`<form action="/szukaj"><input name="q"></form>${offers}`) : never));

  const stores = [shop('zawieszona'), shop('sprawna')];
  const updates: StoreUpdate[] = [];
  const session = createSearchSession({
    getAdapters: () => stores,
    makeDriver: (id) => createSearchDriver(stores.find((s) => s.id === id)!),
    parse: parseHtml,
    getSettings: () => ({ ...DEFAULT_SETTINGS, timeoutMs: LIMIT_MS, enabledStores: stores.map((s) => s.id) }),
    emit: (update) => void updates.push(update),
    maxParallel: 1,
  });
  const seen = (id: number): unknown => updates.filter((u) => u.searchId === id).map((u) => `${u.storeId} ${u.status.kind}`);
  const of = (store: StoreAdapter): Promise<StoreStatus | undefined> =>
    runStoreSearch(store, 'lcd', createSearchDriver(store), { timeoutMs: LIMIT_MS, signal: new AbortController().signal, parse: parseHtml }).then((o) => o?.status);

  const first = session.search('lcd');
  const field = { inputSelector: '[name=q]', url: 'https://wolna.test/' };
  const [picture, late] = await Promise.all([of(shop('obraz')), of(shop('wolna', { startSearch: (query) => ({ kind: 'form', query, ...field }) }))]);
  t.equal('wyniki przy wolnym obrazku', picture, { kind: 'ok', count: 1, guest: false });
  t.equal('strona, która nie przyszła', late, { kind: 'timeout' });
  await t.until('wynik następnej hurtowni', () => updates.some((u) => u.status.kind === 'ok'));
  t.equal('koniec czasu', seen(first), ['sprawna queued', 'zawieszona searching', 'zawieszona timeout', 'sprawna searching', 'sprawna ok']);

  const before = t.requestsTo('zawieszona.test').length;
  const second = session.search('lcd');
  await t.until('druga próba', () => t.requestsTo('zawieszona.test').length > before);
  await sleep(2 * SETTLE_MS);
  session.cancel('zawieszona');
  await t.until('wynik po przerwaniu', () => updates.some((u) => u.searchId === second && u.status.kind === 'ok'));
  t.equal('przerwane', seen(second), ['sprawna queued', 'zawieszona searching', 'sprawna searching', 'sprawna ok']);
  t.equal('okna po szukaniu', BrowserWindow.getAllWindows().length, 0);
});

/**
 * What Electron itself says about a page that did not open holds its whole address. The script reads the real output of
 * this scenario: it may hold no address at all (scripts/electron-check.mjs).
 */
scenario('blad-wczytania', async (t) => {
  const PHRASE = 'FrazaZeZnakiem';
  const warnings: Error[] = [];
  process.on('warning', (w) => warnings.push(w));
  t.site('sklep.test', () => Response.error());
  const store = t.store({ startSearch: (query) => ({ kind: 'url', url: `${HOME}szukaj?q=${query}` }) });
  const about = (): Error[] => warnings.filter((w) => w.message.includes(PHRASE));
  const outcome = await runStoreSearch(store, PHRASE, createSearchDriver(store), { timeoutMs: 1500, signal: new AbortController().signal, parse: parseHtml });
  t.equal('wynik szukania', outcome?.status.kind, 'error');
  await t.until('ostrzeżenie Electrona o szukaniu', () => about().length === 1);
  openStoreWindow(store, `${HOME}szukaj?q=${PHRASE}`);
  await t.until('ostrzeżenie Electrona o oknie', () => about().length === 2);
  // Other warnings are still heard of.
  process.emitWarning('próba', { type: 'ProbaWarning', code: 'PROBA' });
  await t.until('inne ostrzeżenie', () => warnings.some((w) => w.name === 'ProbaWarning'));
  // A failure nobody caught still says what it was.
  void Promise.reject(new Error(`awaria próbna przy '${HOME}szukaj?q=${PHRASE}'`));
  await t.until('ostrzeżenie o awarii', () => warnings.some((w) => w.message.includes('awaria próbna')));
  const said = ['ostrzeżenie: electron: Failed to load URL: (adres) with error: ERR_FAILED', 'ostrzeżenie: ProbaWarning PROBA: próba', 'awaria próbna przy (adres)'];
  t.equal('konsola', said.map((text) => t.console.some((line) => line.includes(text))), [true, true, true]);
  t.equal('fraza w konsoli', t.console.filter((line) => line.includes(PHRASE)), []);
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

scenario('diagnostyka', async (t) => {
  const MARKER = '9f8e7d6c5b4a39281706';
  const LOG = 'przekroczenia-czasu.log';
  const marked = `<!-- ${MARKER} --><p class="${MARKER} opis" data-klient="${MARKER}">Klient Kowalski ${MARKER}</p><a href="/konto?sid=${MARKER}">Konto</a>
    <input type="hidden" name="csrf" value="${MARKER}"><script>window.stan = '${MARKER}'</script>
    <style>@import "http://";</style>`; // jsdom complains about such a style, with the address of the page
  // Added once the page is there, as shops do with a chat: before that Electron runs no script in the page at all.
  const chat = `<script>onload = () => setTimeout(() => (document.body.append(document.createElement('iframe')), (frames[0].location = '/czat')), 50)</script>`;
  t.site('sklep.test', (url) => {
    // Slower than the search, so the page with it keeps loading. A promise that nobody holds would be dropped, and the answer with it.
    if (url.pathname === '/czat') return sleep(60_000).then(() => page(''));
    return page(marked + (url.pathname === '/szukaj' ? chat : ''), MARKER);
  });
  const nothingOf = (what: string, texts: Iterable<string>): void =>
    t.equal(what, [...texts].filter((text) => text.includes(MARKER) || /kowalski|https?:/i.test(text)), []);

  const { made: win, choose } = withMenu(() => openStoreWindow(t.store(), `${HOME}konto?sid=${MARKER}`)!);
  await t.until('strona sklepu', () => win.webContents.getURL().startsWith(`${HOME}konto`) && !win.webContents.isLoading());
  const save = (): void => choose('Zapisz stronę do diagnostyki');

  save();
  await t.until('pytanie o zapis', () => t.questions.length === 1);
  await sleep(SETTLE_MS);
  t.equal('pliki po odmowie', [...diagnosticFiles(t).keys()], []);
  t.onQuestion(() => SAVE);
  save();
  await t.until('zapis strony', () => t.shownFiles.length > 0);
  const [name = '', report = ''] = [...diagnosticFiles(t)][0] ?? [];
  t.equal('nazwa zapisu', /^sklep-\d{8}-\d{6}\.json$/.test(name), true);
  t.equal('pokazany plik', t.shownFiles, [join(diagnosticsFolder(), name)]);
  t.equal('opis elementu', ['"opis"', '"xxxxxx xxxxxxxx 0x0x0x0x0x0x00000000"'].map((x) => report.includes(x)), [true, true]);

  // The whole description first, then the same without names; another second gives the file another name.
  await sleep(1100);
  const before = t.questions.length;
  t.onQuestion(() => (t.questions.length === before + 1 ? 'Pokaż całość' : 'Zapisz bez nazw'));
  const known = new Set(BrowserWindow.getAllWindows());
  save();
  const preview = (): BrowserWindow | undefined => BrowserWindow.getAllWindows().find((w) => !known.has(w));
  await t.until('okno z całym opisem', () => preview()?.webContents.isLoading() === false && preview()!.webContents.getURL() !== '');
  t.equal('okno opisu', [preview()!.getTitle(), t.shownFiles.length, t.questions.length], ['Cały opis strony', 1, before + 1]);
  preview()!.close();
  await t.until('zapis bez nazw', () => t.shownFiles.length === 2);
  const bare = readFileSync(t.shownFiles[1]!, 'utf8');
  t.equal('opis bez nazw', ['"opis"', '"classes"', '"id"', '"xxxxxx xxxxxxxx 0x0x0x0x0x0x00000000"'].map((x) => bare.includes(x)), [false, false, false, true]);
  t.equal('pytanie po podglądzie', t.questions.length, before + 2);
  for (const q of t.questions) checkPreview(t, q, 'sklep.test');
  nothingOf('treść strony w podglądzie', t.questions.map((q) => q.message));

  const driver = createElectronDriver(t.store());
  const outcome = await runStoreSearch(t.store(), MARKER, driver, { timeoutMs: 1500, signal: new AbortController().signal, parse: parseHtml, onTimeout: logTimeout });
  t.equal('wynik szukania', outcome?.status, { kind: 'timeout' });
  t.equal('wysłana fraza', t.requests.some((r) => r.url === `${HOME}szukaj?q=${MARKER}`), true);
  t.equal('linia logu', /^[\d: -]{19} \| sklep \| strona otwarta, .* po 2 s .* \| w hurtowni: tak \| rozmiar: \d+ znaków\n$/.test(diagnosticFiles(t).get(LOG) ?? ''), true);
  nothingOf('treść strony w plikach', diagnosticFiles(t).values());
  t.equal('konsola ze znacznikiem', t.console.filter((line) => line.includes(MARKER)), []);

  // What an older version left there: its log lines go at the start of the program, its pages with the button.
  const put = (file: string, text: string): void => writeFileSync(join(diagnosticsFolder(), file), text);
  put(LOG, `2026-12-11 10:54:01 | sklep | „${MARKER}” | wysłano: ${HOME}szukaj?q=${MARKER}\n${diagnosticFiles(t).get(LOG)}`);
  dropOldLogLines();
  nothingOf('treść strony w plikach po starcie', diagnosticFiles(t).values());
  put('sklep-20261126-090507.html', marked);
  put('faktura.html', 'nie nasz');
  t.equal('liczba zapisów', countDiagnostics(), 4);
  t.equal('usunięte zapisy', clearDiagnostics(), 4);
  t.equal('pliki po usunięciu', [...diagnosticFiles(t).keys()], ['faktura.html']);
});

scenario('czyszczenie-dwa-okna', async (t) => {
  const SSO = 'konto.test';
  const CLEAR = 'Wyczyść sesję';
  const sso = `<a id="sso" href="https://${SSO}/">Zaloguj</a>`;
  t.site('sklep.test', (url) => {
    if (url.pathname === '/szukaj') return page(`${keepLogin}<form id="challenge-form"></form>`);
    return page(sso + (url.pathname === '/' ? '' : keepLogin));
  });
  t.site(SSO, () => page('logowanie'));
  const store = t.store();
  // A search whose page has nothing to read goes on until its time is up.
  const { cleaner, search, updates } = searching([t.store({ startSearch: () => ({ kind: 'url', url: `${HOME}wolno` }) })]);
  if (t.start === 2) {
    t.equal('sesje do wyczyszczenia', [pendingClears(), cleaner.finishPending()], [[], []]);
    t.equal('logowanie po restarcie', await loginSeen(await opened(t)), LOGGED_OUT);
    return;
  }

  // Three pages that hold the login: the store's window, a verification and a search still running.
  const { made, choose } = withMenu(() => logIn(t, store));
  const win = await made;
  t.onQuestion(() => ALLOW);
  await click(win, '#sso');
  await t.until('strona logowania', () => win.webContents.getURL() === `https://${SSO}/`);
  openStoreWindow(store, `${HOME}konto`);
  await t.until('powrót do sklepu', () => win.webContents.getURL() === `${HOME}konto`);
  const { window: check } = await searched(t, store);
  t.offScreen(check);
  revealSearchWindow(store, check);
  search.search('lcd');
  await t.until('trwające szukanie', () => t.requests.some((r) => r.url === `${HOME}wolno`));
  t.equal('okna przed czyszczeniem', BrowserWindow.getAllWindows().length, 3);

  const before = t.questions.length;
  t.onQuestion((q) => (q.buttons.includes(CLEAR) ? CLEAR : 'OK'));
  choose(CLEAR);
  await t.until('komunikat o wyczyszczeniu', () => t.questions.length === before + 2);
  t.equal('komunikat', t.questions.at(-1)?.message, 'Wyczyszczono logowanie w programie. Na serwerze hurtowni sesja może trwać, dopóki nie wygaśnie. Żeby zakończyć ją od razu, użyj „Wyloguj” na stronie hurtowni.');
  t.equal('dawne okna', [win.isDestroyed(), check.isDestroyed()], [true, true]);
  const open = BrowserWindow.getAllWindows();
  t.equal('okna po czyszczeniu', open.length, 1);
  await t.until('strona startowa', () => open[0]!.getTitle() === TITLE && !open[0]!.webContents.isLoading());
  await sleep(SETTLE_MS);
  t.equal('logowanie po czyszczeniu', await loginSeen(open[0]!), LOGGED_OUT);
  t.equal('przerwane szukanie', updates.map((u) => u.status), [{ kind: 'searching' }, { kind: 'error', message: 'szukanie przerwane przez czyszczenie sesji' }]);
  t.equal('sesje do wyczyszczenia', [pendingClears(), cleaner.busy(store.id)], [[], false]);

  // The consent went with the login: the program asks again.
  t.onQuestion(() => CANCEL);
  const later = t.requestsTo(SSO).length;
  await press(open[0]!);
  await click(open[0]!, '#sso');
  await t.until('ponowne pytanie', () => t.questions.at(-1)?.message === question(SSO));
  await sleep(SETTLE_MS);
  t.equal('żądania bez zgody', t.requestsTo(SSO).length, later);
  t.startAgain();
});

scenario('czyszczenie-przerwane', async (t) => {
  for (const host of ['sklep.test', 'inna.test']) t.site(host, (url) => page(url.pathname === '/konto' ? keepLogin : ''));
  const [store, other] = [t.store(), otherStore(t)];
  const { cleaner } = searching([store, other]);
  if (t.start === 1) {
    // Ends as usual, so that the logins are on the disk together with the key they are encrypted with.
    await logIn(t, store);
    await logIn(t, other, OTHER_TITLE);
    return t.startAgain();
  }
  if (t.start === 2) {
    t.equal('logowania sprzed czyszczenia', [await loginSeen(await opened(t)), await loginSeen(await opened(t, other, OTHER_TITLE))], [LOGGED_IN, LOGGED_IN]);
    void cleaner.clear(store.id);
    return t.crash();
  }
  t.equal('po przerwaniu', [pendingClears(), sessionFolder(store.id), sessionFolder(other.id)], [[store.id], true, true]);
  t.equal('niedokończone', cleaner.finishPending(), []);
  t.equal('po starcie', [pendingClears(), sessionFolder(store.id), sessionFolder(other.id)], [[], false, true]);
  t.equal('logowanie', await loginSeen(await opened(t)), LOGGED_OUT);
  t.equal('logowanie w innej hurtowni', await loginSeen(await opened(t, other, OTHER_TITLE)), LOGGED_IN);
});

/** The cookie database of a store and what lies beside it. */
const cookieFolder = (id: string): string => join(app.getPath('sessionData'), 'Partitions', `store-${id}`, 'Network');
const cookieFile = (id: string): string => join(cookieFolder(id), 'Cookies');
/** The files of that folder with `text` in them. */
const filesWith = (id: string, text: string): string[] => readdirSync(cookieFolder(id)).filter((name) => readFileSync(join(cookieFolder(id), name)).includes(text));
const migrationMemory = (): unknown => readJson(dataFile('cookie-migration.json'));
/** The start of the installed program, as main.ts makes it. */
async function startedAsInstalled(stores: StoreAdapter[]): Promise<StoreCleaner> {
  const { cleaner } = searching(stores);
  await prepareSavedSessions(cleaner, (id) => stores.find((s) => s.id === id)?.name, true);
  return cleaner;
}

scenario(
  'migracja-1.0.1',
  async (t) => {
    const VALUE = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    // More than one, so that writing them again also moves them about in the file.
    const COUNT = 60;
    t.site('sklep.test', (url) =>
      page(url.pathname === '/' ? 'sklep' : `<script>for (let i = 0; i < ${COUNT}; i++) document.cookie = 'c' + i + '=${VALUE}' + i + '; max-age=99999';</script>`),
    );
    const store = t.store();
    const cookiesSeen = (win: Shown): Promise<unknown> => run(win, `document.cookie.split('; ').filter((c) => c.includes('=${VALUE}')).length`);
    if (t.start === 1) {
      const win = await opened(t);
      openStoreWindow(store, `${HOME}konto`);
      await t.until('zapisane ciasteczka', async () => win.webContents.getURL().endsWith('/konto') && (await cookiesSeen(win)) === COUNT);
      return t.startAgain();
    }
    if (t.start === 2) {
      t.equal('po wersji 1.0.1', [cookieState(cookieFile(store.id)), filesWith(store.id, VALUE)], ['plain', ['Cookies']]);
      await startedAsInstalled([store]);
      t.equal('pamięć po próbie', migrationMemory(), { tried: [store.id], kept: [] });
    } else {
      t.equal('po migracji', cookieState(cookieFile(store.id)), 'clean');
      // Chromium leaves an old value in the free part of the file only now and then; here it always does.
      const db = new DatabaseSync(cookieFile(store.id));
      db.exec(`PRAGMA secure_delete = 0; CREATE TABLE dawne AS SELECT '${VALUE}' AS value; DROP TABLE dawne`);
      db.close();
      t.equal('dawna wartość przed kontrolą', filesWith(store.id, VALUE), ['Cookies']);
      await startedAsInstalled([store]);
      t.equal('dawna wartość na dysku', filesWith(store.id, VALUE), []);
      t.equal('pamięć po kontroli', migrationMemory(), { tried: [], kept: [] });
    }
    t.equal('pytania', t.questions, []);
    t.equal('ciasteczka w sesji', await cookiesSeen(await opened(t)), COUNT);
    if (t.start === 2) t.startAgain();
  },
  { from101: true },
);

/** Another program holds the file, as a backup or an antivirus may; ends together with this one. */
async function lockedByAnother(t: CheckTools, file: string): Promise<void> {
  const script = "$f = [IO.File]::Open($env:PLIK, 'Open', 'Read', 'None'); 'trzymam'; [Console]::In.ReadLine() | Out-Null";
  const other = spawn('powershell.exe', ['-NoProfile', '-Command', script], { env: { ...process.env, PLIK: file }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  let said = '';
  other.stdout.on('data', (text) => (said += String(text)));
  await t.until('zablokowany plik', () => said.includes('trzymam'));
}

scenario(
  'migracja-zablokowana',
  async (t) => {
    for (const host of ['sklep.test', 'inna.test']) t.site(host, (url) => page(url.pathname === '/konto' ? keepLogin : ''));
    const [store, other] = [t.store(), otherStore(t)];
    if (t.start === 1) {
      await logIn(t, store);
      await logIn(t, other, OTHER_TITLE);
      return t.startAgain();
    }
    if (t.start < 4) await lockedByAnother(t, cookieFile(store.id));
    t.onQuestion((q) => (q.buttons.includes('Usuń te logowania') ? 'Usuń te logowania' : 'OK'));
    const cleaner = await startedAsInstalled([store, other]);
    if (t.start === 2) {
      t.equal('po pierwszej próbie', [t.questions, migrationMemory()], [[], { tried: ['inna', store.id], kept: [] }]);
      return t.startAgain();
    }
    if (t.start === 3) {
      t.equal('pytania', t.questions, [
        {
          message: 'Nie udało się sprawdzić, czy logowania do Sklep są zapisane na dysku z szyfrowaniem.',
          buttons: ['Usuń te logowania', 'Zostaw', 'Zapytaj później'],
          byDefault: 'Zapytaj później',
          onEsc: 'Zapytaj później',
        },
        { message: 'Nie udało się wyczyścić wszystkiego. Program dokończy to przy następnym uruchomieniu.', buttons: ['OK'], byDefault: 'OK', onEsc: 'OK' },
      ]);
      t.equal('czeka na następny start', [cleaner.busy(store.id), pendingClears(), sessionFolder(store.id), migrationMemory()], [true, [store.id], true, { tried: [], kept: [] }]);
      return t.startAgain();
    }
    t.equal('po odblokowaniu', [t.questions, pendingClears(), sessionFolder(store.id), cleaner.busy(store.id)], [[], [], false, false]);
    t.equal('logowanie', await loginSeen(await opened(t)), LOGGED_OUT);
    t.equal('logowanie w innej hurtowni', await loginSeen(await opened(t, other, OTHER_TITLE)), LOGGED_IN);
  },
  { from101: true },
);

/** Connects the main window as main.ts does it, with only these stores in the program, and waits until its page shows the first. */
async function connected(t: CheckTools, win: BrowserWindow, store: StoreAdapter, ...others: StoreAdapter[]): Promise<void> {
  saveSettings({ ...DEFAULT_SETTINGS, enabledStores: [store.id], startDone: true });
  const registry = createStoreRegistry({ builtIn: [store, ...others], load: () => [], save: () => undefined });
  registerIpc(win, registry, createProgramCleaner(() => undefined), { smoke: false });
  startUpdates(win, noUpdates());
  await t.until('okno programu', async () => String(await textOf(win)).includes(store.name));
}

/** Opens the wizard from the main window's page; its window and panel, once that asks for an address. */
async function wizardFrom(t: CheckTools, win: BrowserWindow): Promise<{ wizard: BaseWindow; panel: WebContentsView }> {
  const before = BaseWindow.getAllWindows();
  await run(win, 'api.addStore()');
  const wizard = BaseWindow.getAllWindows().find((w) => !before.includes(w))!;
  const panel = wizard.contentView.children[0] as WebContentsView;
  await t.until('panel kreatora', async () => String(await textOf(panel)).includes('Wklej adres hurtowni.'));
  return { wizard, panel };
}

/** How the page's fonts load. */
const fontsOf = (win: Shown): Promise<unknown> => run(win, 'Promise.all([...document.fonts].map((f) => f.load())).then((all) => all.map((f) => f.status))', 'czcionki');
const FONTS = ['loaded', 'loaded', 'loaded'];

/** The page of the program at `address` can take its window nowhere else. */
async function staysOwn(t: CheckTools, win: Shown, address: string): Promise<void> {
  const windows = BaseWindow.getAllWindows().length;
  for (const url of [`https://${FOREIGN}/x`, ownAddress('index'), ownAddress('teach')].filter((u) => u !== address)) {
    goTo(win, url);
    await run(win, `void window.open(${JSON.stringify(url)})`);
    await sleep(SETTLE_MS);
    t.equal(`strona po próbie wejścia na ${url}`, win.webContents.getURL(), address);
  }
  t.equal('nowe okna', BaseWindow.getAllWindows().length - windows, 0);
  t.equal('żądania obcego', t.requestsTo(FOREIGN), []);
}

const PICTURE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

scenario('interfejs-app', async (t) => {
  const price = { amount: 1, currency: 'PLN', vatMode: 'brutto', text: '1 zł' } as const;
  const store = t.store({
    extract: () => [{ storeId: 'sklep', title: 'lcd', price, availabilityText: '', inStock: null, url: `${HOME}p/1`, imageUrl: `${HOME}1.png` }],
  });
  t.site('sklep.test', (url) =>
    url.pathname === '/1.png' ? new Response(PICTURE, { headers: { 'content-type': 'image/png' } }) : page('<p class="produkt">lcd</p>'),
  );
  /** Errors and warnings of the program's own pages; the stores' pages have theirs. */
  const said: string[] = [];
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (e) => void (wc.getURL().startsWith('app:') && ['error', 'warning'].includes(e.level) && said.push(e.message)));
  });
  const win = createMainWindow();
  // Off the screen a page counts as hidden, and a hidden page asks for no pictures.
  win.webContents.setBackgroundThrottling(false);
  await connected(t, win, store);
  const address = 'app://gsmradar/index.html';
  t.equal('adres okna', win.webContents.getURL(), address);
  t.equal('czcionki okna', await fontsOf(win), FONTS);
  await run(win, `document.querySelector('#query').value = 'lcd'; document.querySelector('#search-form button').click()`);
  await t.until('miniatura', () => run(win, `(document.querySelector('#results img')?.naturalWidth ?? 0) > 0`));
  await staysOwn(t, win, address);

  // The page may load itself again, as the dev server asks it to, and is still answered.
  await run(win, 'window.stara = true');
  void run(win, 'location.reload()').catch(() => undefined);
  await t.until('strona od nowa', async () => (await run(win, 'window.stara === undefined')) && String(await textOf(win)).includes(store.name));

  // The second wizard has a panel and a channel of its own.
  for (const _ of [1, 2]) {
    const { wizard, panel } = await wizardFrom(t, win);
    t.equal('adres panelu', panel.webContents.getURL(), 'app://gsmradar/teach.html');
    t.equal('czcionki panelu', await fontsOf(panel), FONTS);
    await staysOwn(t, panel, 'app://gsmradar/teach.html');
    void run(panel, `teach.send({ type: 'cancel' })`).catch(() => undefined);
    await t.until('zamknięcie kreatora', () => wizard.isDestroyed());
  }
  const status = async (path: string): Promise<number> => (await session.defaultSession.fetch(`app://gsmradar/${path}`)).status;
  t.equal('pliki spoza stron', await Promise.all(['index.html', '..%2fmain%2fmain.js', '..%5cmain%5cmain.js', 'assets'].map(status)), [200, 404, 404, 404]);
  t.equal('błędy stron', said, []);
  // The pages' own policy holds at their new address.
  const inline = `const s = document.createElement('script'); s.textContent = 'window.wstrzyknieto = true'; document.body.append(s); window.wstrzyknieto ?? null`;
  t.equal('skrypt wpisany w stronę', [await run(win, inline), said.length], [null, 1]);
});

scenario('wylogowanie-w-ustawieniach', async (t) => {
  const store = t.store();
  // Not ticked: its login stays until the user logs out.
  const other = otherStore(t);
  for (const host of ['sklep.test', 'inna.test']) t.site(host, (url) => page(url.pathname === '/konto' ? keepLogin : 'sklep'));
  const win = createMainWindow();
  await connected(t, win, store, other);
  const first = await logIn(t, store);
  const second = await logIn(t, other, OTHER_TITLE);
  await run(win, `document.querySelector('#settings-link').click()`);

  const refused = t.questions.length;
  await click(win, '#settings .log-out-all');
  await t.until('pytanie', () => t.questions.length === refused + 1);
  await sleep(SETTLE_MS);
  t.equal('logowania po odmowie', [await loginSeen(first), await loginSeen(second)], [LOGGED_IN, LOGGED_IN]);

  t.onQuestion((q) => (q.buttons.includes('Wyloguj') ? 'Wyloguj' : 'OK'));
  const said = async (button: string): Promise<string | undefined> => {
    const before = t.questions.length;
    await click(win, button);
    await t.until('komunikat o wylogowaniu', () => t.questions.length === before + 2);
    return t.questions.at(-1)?.message;
  };
  t.equal('jedna hurtownia', await said('#settings .log-out[data-store-id="inna"]'), 'Wylogowano w programie.');
  t.equal('okna', [first.isDestroyed(), second.isDestroyed()], [false, true]);
  t.equal('logowania po jednej', [await loginSeen(first), await loginSeen(await opened(t, other, OTHER_TITLE))], [LOGGED_IN, LOGGED_OUT]);
  await logIn(t, other, OTHER_TITLE);
  t.equal('wszystkie hurtownie', await said('#settings .log-out-all'), 'Wylogowano ze wszystkich hurtowni w programie.');
  t.equal('logowania po wszystkich', [await loginSeen(await opened(t)), await loginSeen(await opened(t, other, OTHER_TITLE))], [LOGGED_OUT, LOGGED_OUT]);
  const cache = (id: string): boolean => existsSync(join(app.getPath('sessionData'), 'Partitions', `store-${id}`, 'Cache'));
  t.equal('sesje i zapisane strony', [sessionFolder(store.id), cache(store.id), cache(other.id), pendingClears()], [true, false, false, []]);
});

scenario('obca-ramka-ipc', async (t) => {
  const pageWindow = (preload: string): BrowserWindow =>
    new BrowserWindow({
      // Frames inside get the program's API as well, which the real windows never give them: only the check of the sender is left.
      webPreferences: { preload: join(__dirname, `../preload/${preload}.js`), sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true },
      ...storeWindowOptions(),
    });
  const answerTo = (frame: WebFrameMain, code: string): Promise<unknown> =>
    answered(code, frame.executeJavaScript(`${code}.then(() => 'odpowiedź', (e) => e.message)`));
  const refusal = (channel: string): string => `Error invoking remote method '${channel}': Error: odmowa`;
  /** Nothing asked by this frame is answered, and nothing it wants happens. */
  const refused = async (frame: WebFrameMain): Promise<void> => {
    const windows = BaseWindow.getAllWindows().length;
    t.equal('odczyt ustawień', await answerTo(frame, 'api.getSettings()'), refusal('get-settings'));
    t.equal('zapis ustawień', await answerTo(frame, 'api.setSettings({})'), refusal('set-settings'));
    t.equal('kreator', await answerTo(frame, 'api.addStore()'), refusal('add-store'));
    t.equal('skutki', [loadSettings().enabledStores, BaseWindow.getAllWindows().length - windows], [['sklep'], 0]);
  };

  const win = pageWindow('preload');
  const address = showOwnPage(win.webContents, 'index');
  await connected(t, win, t.store());
  const { mainFrame } = win.webContents;
  t.equal('strona programu', await answerTo(mainFrame, 'api.getSettings()'), 'odpowiedź');

  // The very same page, but in a frame.
  const framed = `new Promise((done) => {
    const frame = document.createElement('iframe');
    frame.onload = () => done();
    frame.src = ${JSON.stringify(address)};
    document.body.append(frame);
  })`;
  await run(win, framed, 'ramka');
  t.equal('adres ramki', mainFrame.frames.map((f) => f.url), [address]);
  await refused(mainFrame.frames[0]!);

  // The very same page, but in another window.
  const other = pageWindow('preload');
  showOwnPage(other.webContents, 'index');
  await t.until('drugie okno', () => run(other, `document.readyState === 'complete' && 'api' in window`));
  await refused(other.webContents.mainFrame);

  // Only the wizard's own panel speaks to the wizard, also to the second one.
  const stranger = pageWindow('teachPreload');
  showOwnPage(stranger.webContents, 'teach');
  await t.until('obcy panel', () => run(stranger, `document.readyState === 'complete' && 'teach' in window`));
  for (const _ of [1, 2]) {
    const { wizard, panel } = await wizardFrom(t, win);
    t.equal('obcy panel', await answerTo(stranger.webContents.mainFrame, `teach.send({ type: 'cancel' })`), refusal('teach-send'));
    await sleep(SETTLE_MS);
    t.equal('kreator po obcym panelu', wizard.isDestroyed(), false);
    void run(panel, `teach.send({ type: 'cancel' })`).catch(() => undefined);
    await t.until('zamknięcie kreatora', () => wizard.isDestroyed());
  }

  // The right window with another page in it.
  t.site(FOREIGN, () => page('obca'));
  await win.webContents.loadURL(`https://${FOREIGN}/`);
  await refused(win.webContents.mainFrame);
});

scenario('miniatura-przekierowanie', async (t) => {
  const png = (body: BodyInit): Response => new Response(body, { headers: { 'content-type': 'image/png' } });
  const CHUNK = 64 * 1024;
  const WHOLE = 40 * 1024 * 1024;
  /** Bytes the store has sent of its endless pictures, and whether it saw their transfer end early. */
  const sent = { duzy: 0, wisi: 0 };
  const cutOff = { duzy: false, wisi: false };
  /** A picture without Content-Length: `size` bytes, after which nothing more comes. */
  const long = (name: keyof typeof sent, size: number, ends: boolean): Response =>
    png(
      new ReadableStream<Uint8Array>({
        async pull(out) {
          if (sent[name] === size) return ends ? out.close() : new Promise(() => undefined);
          sent[name] += CHUNK;
          out.enqueue(new Uint8Array(CHUNK));
          await sleep(1);
        },
        cancel: () => void (cutOff[name] = true),
      }),
    );
  t.site('sklep.test', (url) => {
    const [, step, n] = /^\/(petla|http)(\d)$/.exec(url.pathname) ?? [];
    if (step) return n === '0' ? png(PICTURE) : redirect(`${step === 'http' ? 'http' : 'https'}://sklep.test/${step}${Number(n) - 1}`);
    if (url.pathname === '/obcy') return redirect(`https://${FOREIGN}/1.png`);
    if (url.pathname === '/cdn') return redirect('https://img.sklep.test/1.png');
    if (url.pathname === '/duzy') return long('duzy', WHOLE, true);
    if (url.pathname === '/wisi') return long('wisi', CHUNK, false);
    return png(PICTURE);
  });
  for (const host of [FOREIGN, 'img.sklep.test']) t.site(host, () => png(PICTURE));

  const store = t.store();
  const { cleaner } = searching([store]);
  const thumbs = createThumbRegistry();
  serveThumbnails(thumbs, () => store.homeUrl, cleaner.busy);
  /** What the main window gets for a picture of the store: the status and the number of bytes. */
  const got = async (path: string, scheme = 'https'): Promise<[number, number]> => {
    const thumb = thumbs.register(store.id, store.homeUrl, `${scheme}://sklep.test/${path}`)!;
    const res = await answered(`miniatura ${path}`, session.defaultSession.fetch(thumb));
    return [res.status, (await res.arrayBuffer()).byteLength];
  };
  const [picture, none] = [[200, PICTURE.byteLength], [404, 0]];

  t.equal('zwykła miniatura', await got('1.png', 'http'), picture);
  t.equal('przekierowanie do obcego', await got('obcy'), none);
  t.equal('przekierowanie do poddomeny', await got('cdn'), picture);
  for (const step of ['petla', 'http']) t.equal(`trzy i cztery przekierowania (${step})`, [await got(`${step}3`), await got(`${step}4`)], [picture, none]);
  await sleep(SETTLE_MS);
  t.equal('żądania obcego', t.requestsTo(FOREIGN), []);
  t.equal('pierwsze żądania', t.requests.slice(0, 4).map((r) => [r.url, r.session]), [
    [`${HOME}1.png`, 'store-sklep'],
    [`${HOME}obcy`, 'store-sklep'],
    [`${HOME}cdn`, 'store-sklep'],
    ['https://img.sklep.test/1.png', 'store-sklep'],
  ]);
  t.equal('żądania http', t.requests.filter((r) => !r.url.startsWith('https:')), []);

  t.equal('miniatura ponad limit', await got('duzy'), none);
  await t.until('przerwane pobieranie', () => cutOff.duzy);
  // A little more than the limit is on its way when the program hangs up.
  t.equal('wysłane przed przerwaniem', sent.duzy > THUMB_MAX_BYTES && sent.duzy < 2 * THUMB_MAX_BYTES, true);

  // Clearing the session ends a request under way.
  const hanging = got('wisi');
  await t.until('początek miniatury', () => sent.wisi === CHUNK);
  t.equal('wyczyszczone', await cleaner.clear(store.id), true);
  t.equal('miniatura w czasie czyszczenia', await hanging, none);
  await t.until('przerwane czyszczeniem', () => cutOff.wisi);
  t.equal('miniatura po czyszczeniu', await got('2.png'), picture);
});
