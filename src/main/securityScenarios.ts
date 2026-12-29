// What the pages of a store may do in the program's windows, tried on a real Electron with faked stores.
import { BaseWindow, BrowserWindow, session, type WebContents, type WebContentsView } from 'electron';
import type { StoreAdapter } from '../core/adapter';
import { createStoreRegistry } from '../core/recipeStore';
import { runStoreSearch } from '../core/runner';
import { NONSENSE_QUERY } from '../core/teachChecks';
import { NOTE_NO_LOGIN_MARKER } from '../core/teachController';
import { MSG_ALREADY_KNOWN, MSG_LOAD_FAILED, MSG_NO_RESULTS_SEARCH } from '../core/teachFlow';
import type { StoreRecipe } from '../shared/recipe';
import { DEFAULT_SETTINGS, type StoreStatus } from '../shared/types';
import { createElectronDriver, parseHtml, storePartition } from './electronDriver';
import { type CheckTools, page, redirect, scenario, sleep } from './securityCheck';
import { openStoreWindow, revealSearchWindow } from './storeWindows';
import type { TeachMode } from './teachTarget';
import { openTeachWindow } from './teachWindow';

const HOME = 'https://sklep.test/';
const TITLE = 'sklep.test — Sklep';
const FOREIGN = 'obcy.test';
const CANCEL = 'Anuluj';
const IN_BROWSER = 'Otwórz w mojej przeglądarce';
const ALLOW = 'Zezwól w tym oknie';
/** Long enough for a page to go where it should not. */
const SETTLE_MS = 400;

const question = (host: string): string =>
  `Strona hurtowni Sklep chce przejść do ${host}. Wpisuj tam hasło tylko wtedy, gdy znasz ten adres.`;
const moved = (host: string): string => `hurtownia przeniosła się na inny adres: ${host}`;
const movedStatus = (host: string): StoreStatus => ({ kind: 'error', message: moved(host) });

/** What shows a page: a window, or a view in one. */
type Shown = Pick<BrowserWindow, 'webContents'>;

const run = (win: Shown, code: string): Promise<unknown> => win.webContents.mainFrame.executeJavaScript(code, true);
/** Clicks an element of the page once it is there: a page counts as open before all of it has been read. */
const click = (win: Shown, selector: string): Promise<unknown> =>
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
async function press(win: Shown): Promise<void> {
  for (const type of ['mouseDown', 'mouseUp'] as const) win.webContents.sendInputEvent({ type, x: 900, y: 600, button: 'left', clickCount: 1 });
  await sleep(50);
}
/** The text of the page; null when the page went away before it answered (that answer never comes). */
const textOf = (win: Shown): Promise<unknown> =>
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
async function searched(t: CheckTools, store: StoreAdapter): Promise<{ status: StoreStatus | undefined; window: BrowserWindow }> {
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

// --- the wizard -------------------------------------------------------------------------------------------------

interface Wizard {
  win: BaseWindow;
  /** The store page on the left, as it is now. */
  store(): WebContentsView;
  /** Waits until the panel says `text`. */
  says(text: string): Promise<void>;
  /** Types into the panel's field, when given, and clicks its button. */
  answer(label: string, typed?: string): Promise<void>;
  /** Cancels and waits until the window is gone. */
  cancel(): Promise<void>;
}

/** The real wizard with an empty list of stores, except `known` and `taught`. */
async function wizard(t: CheckTools, o: { mode?: TeachMode; known?: string; taught?: StoreRecipe } = {}): Promise<Wizard> {
  const registry = createStoreRegistry({
    builtIn: o.known ? [t.store({ homeUrl: o.known })] : [],
    load: () => (o.taught ? [o.taught] : []),
    save: () => undefined,
  });
  const before = BaseWindow.getAllWindows();
  openTeachWindow({ registry, getSettings: () => DEFAULT_SETTINGS }, o.mode ?? { kind: 'new' });
  const win = BaseWindow.getAllWindows().find((w) => !before.includes(w));
  if (!win) throw new Error('kreator się nie otworzył');
  const views = (): WebContentsView[] => win.contentView.children as WebContentsView[];
  const panel = views()[0]!;
  const says = async (text: string): Promise<void> => {
    let said: unknown;
    await t.until(`panel: „${text}”`, async () => String((said = await textOf(panel))).includes(text), 20_000).catch((e: Error) => {
      throw new Error(`${e.message}; jest „${String(said)}”`);
    });
  };
  const answer = async (label: string, typed?: string): Promise<void> => {
    if (typed !== undefined) await run(panel, `document.querySelector('input:not([name="name"])').value = ${JSON.stringify(typed)}`);
    const clicked = `(() => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent === ${JSON.stringify(label)} && !x.disabled);
      b?.click();
      return b !== undefined;
    })()`;
    await t.until(`przycisk „${label}”`, () => run(panel, clicked));
  };
  return {
    win,
    store: () => views().find((v) => v !== panel)!,
    says,
    answer,
    async cancel() {
      await answer('Przerwij dodawanie');
      await t.until('zamknięcie kreatora', () => win.isDestroyed());
    },
  };
}

/** Writes down every script the program runs in the page, with where the page was then and once the script had run. */
function recordScripts(wc: WebContents): { url: string; code: string }[] {
  const ran: { url: string; code: string }[] = [];
  const record =
    <A extends unknown[]>(original: (...args: A) => Promise<unknown>) =>
    async (...args: A): Promise<unknown> => {
      const code = JSON.stringify(args).slice(0, 60);
      ran.push({ url: wc.getURL(), code });
      try {
        return await original.apply(wc, args);
      } finally {
        if (!wc.isDestroyed()) ran.push({ url: wc.getURL(), code });
      }
    };
  wc.executeJavaScript = record(wc.executeJavaScript) as typeof wc.executeJavaScript;
  wc.executeJavaScriptInIsolatedWorld = record(wc.executeJavaScriptInIsolatedWorld) as typeof wc.executeJavaScriptInIsolatedWorld;
  return ran;
}

const folderOf = (storeId: string): string => storePartition(storeId).replace('persist:', '');

scenario('kreator-przeniesienie', async (t) => {
  const NEW = 'sklep.com.test';
  const cookiesOf = async (id: string): Promise<number> => (await session.fromPartition(storePartition(id)).cookies.get({})).length;
  const cookie = `<script>document.cookie = 'wizyta=PROBA; max-age=9999'</script>`;
  t.site('sklep.test', () => redirect(`http://${NEW}/start`));
  t.site('skrypt.test', () => page(`${cookie}<script>location.href = 'https://${NEW}/'</script>`));
  t.site(NEW, () => page(`${cookie}nowy sklep`, 'Nowy sklep'));

  for (const [address, id] of [['sklep.test', 'u-sklep-test'], ['skrypt.test', 'u-skrypt-test']] as const) {
    const w = await wizard(t);
    t.equal('tytuł bez strony', w.win.getTitle(), 'Dodaj hurtownię');
    await w.says('Wklej adres hurtowni.');
    await w.answer('Dalej', address);
    await w.says(`Zaloguj się po lewej na stronie ${NEW}.`);
    t.equal('strona po lewej', w.store().webContents.getURL(), `https://${NEW}/`);
    t.equal('tytuł okna', w.win.getTitle(), `${NEW} — Dodaj hurtownię`);
    t.equal('sesje żądań do nowego adresu', [...new Set(t.requestsTo(NEW).map((r) => r.session))], [folderOf('u-sklep-com-test')]);
    t.equal('sesje żądań do starego adresu', [...new Set(t.requestsTo(address).map((r) => r.session))], [folderOf(id)]);
    await t.until('ciasteczko nowego sklepu', () => cookiesOf('u-sklep-com-test'));
    await w.cancel();
    await t.until('czyste sesje', async () => (await cookiesOf('u-sklep-com-test')) + (await cookiesOf(id)) === 0);
  }

  // Two addresses that point at each other end with a message; so does a move to a store already on the list.
  t.site('raz.test', () => redirect('https://dwa.test/'));
  t.site('dwa.test', () => redirect('http://raz.test/'));
  t.site('stary.test', () => redirect('https://znany.test/'));
  const w = await wizard(t, { known: 'https://znany.test/' });
  await w.says('Wklej adres hurtowni.');
  await w.answer('Dalej', 'raz.test');
  await w.says(MSG_LOAD_FAILED);
  t.equal('żądania w pętli', [t.requestsTo('raz.test').length, t.requestsTo('dwa.test').length], [2, 2]);
  await w.answer('Dalej', 'stary.test');
  await w.says(MSG_ALREADY_KNOWN);
  t.equal('żądania do znanej hurtowni', t.requestsTo('znany.test'), []);
  t.equal('tytuł bez strony', w.win.getTitle(), 'Dodaj hurtownię');
  await w.cancel();
  t.equal('pytania w kroku adresu', t.questions, []);

  // A store being taught again keeps its address: the user is asked, and the empty page says why.
  const taught: StoreRecipe = {
    version: 1, id: 'u-stary-test', name: 'Stary', homeUrl: 'https://stary.test/', loginUrl: 'https://stary.test/', taughtAt: '2026-12-29',
    currency: 'PLN', vatMode: 'brutto', search: { kind: 'url', template: 'https://stary.test/szukaj?q={query}' }, card: '.produkt',
    fields: { title: { selector: '.nazwa' }, url: { selector: 'a', attr: 'href' }, price: { selector: '.cena' } },
    empty: { unsure: true }, login: { mode: 'none' }, priceRate: 1,
  };
  const again = await wizard(t, { mode: { kind: 'reteach', id: taught.id }, taught });
  await again.says('Zaloguj się po lewej na stronie stary.test.');
  await t.until('powód w pustej stronie', async () => (await textOf(again.store())) === `Stary: ${moved('znany.test')}`);
  t.equal('pytanie', t.questions.map((q) => q.message), [question('znany.test').replace('Sklep', 'Stary')]);
  t.equal('tytuł uczenia od nowa', again.win.getTitle(), 'Naucz od nowa — Stary');
  t.equal('żądania bez zgody', t.requestsTo('znany.test'), []);
  t.equal('żądania http', t.requests.filter((r) => !r.url.startsWith('https:')), []);
  // The wizard stays open on purpose: the program must be able to end like this without crashing.
});

scenario('kreator-sso', async (t) => {
  const SSO = 'konto.test';
  const searchForm = '<form action="/szukaj"><input type="search" name="q"><button>Szukaj</button></form>';
  const product = (name: string, i: number): string =>
    `<li class="produkt"><a class="nazwa" href="/p/${i}">${name} numer ${i}</a> <span class="cena">1${i},00 zł brutto</span></li>`;
  let closedDown = false;
  t.site('sklep.test', (url, request) => {
    if (closedDown) return redirect(`https://${SSO}/`);
    const q = url.searchParams.get('q') ?? '';
    // Only somebody logged in sees results; a guest is sent to log in.
    if (url.pathname === '/logowanie' || (url.pathname === '/szukaj' && request.session === '')) return redirect(`https://${SSO}/login`);
    if (url.pathname !== '/szukaj') return page(`<a id="zaloguj" href="/logowanie">Zaloguj</a>${searchForm}`, 'Sklep');
    return page(`${searchForm}<main>${q === NONSENSE_QUERY ? '<p class="pusto">Brak wyników</p>' : `<ul>${[1, 2, 3, 4].map((i) => product(q, i)).join('')}</ul>`}</main>`);
  });
  t.site(SSO, async (url) => {
    if (url.search === '?wolno') await sleep(2 * SETTLE_MS);
    return url.pathname !== '/sprawdz'
      ? page(`<form id="wejdz" method="post" action="/sprawdz"><input name="login"><button>OK</button></form>${searchForm}<ul>${product('x', 1)}</ul>`, 'Sklep')
      : redirect(`${HOME}konto?code=PROBA`);
  });
  const w = await wizard(t);
  await w.says('Wklej adres hurtowni.');
  await w.answer('Dalej', 'sklep.test');
  await w.says('Zaloguj się po lewej na stronie sklep.test.');
  const store = w.store();
  const wc = store.webContents;
  const ran = recordScripts(wc);
  const outside = (): { url: string; code: string }[] => ran.filter((r) => !r.url.startsWith(HOME));
  const at = (what: string, url: string): Promise<void> => t.until(what, () => wc.getURL().startsWith(url) && !wc.isLoading());

  await click(store, '#zaloguj');
  await t.until('pytanie', () => t.questions.length === 1);
  await sleep(SETTLE_MS);
  t.equal('pytanie', t.questions[0], { message: question(SSO).replace('Sklep', 'sklep.test'), buttons: [CANCEL, IN_BROWSER, ALLOW], byDefault: CANCEL, onEsc: CANCEL });
  t.equal('żądania bez zgody', t.requestsTo(SSO), []);
  t.equal('tytuł sklepu', w.win.getTitle(), 'sklep.test — Dodaj hurtownię');

  let atQuestion = -1;
  t.onQuestion(() => {
    atQuestion = t.requestsTo(SSO).length;
    return ALLOW;
  });
  await press(store);
  await click(store, '#zaloguj');
  await at('strona logowania', `https://${SSO}/login`);
  t.equal('żądania w chwili pytania', atQuestion, 0);
  t.equal('tytuł logowania', w.win.getTitle(), `${SSO} — Dodaj hurtownię`);

  // The wizard goes on while the login page is shown: it reads, watches and marks nothing there.
  await w.answer('Jestem zalogowany');
  await w.says('Wyszukaj po lewej część');
  await sleep(SETTLE_MS);
  await w.answer('Widzę wyniki');
  await w.says(MSG_NO_RESULTS_SEARCH);
  await sleep(SETTLE_MS);
  t.equal('skrypty poza sklepem', outside(), []);

  await click(store, '#wejdz button');
  await at('powrót do sklepu', `${HOME}konto`);
  t.equal('tytuł po powrocie', w.win.getTitle(), 'sklep.test — Dodaj hurtownię');
  await sleep(SETTLE_MS);
  await run(store, `(() => {
    const q = document.querySelector('[name=q]');
    q.value = 'bateria';
    q.dispatchEvent(new Event('input', { bubbles: true }));
    q.form.requestSubmit();
  })()`);
  await at('wyniki', `${HOME}szukaj`);
  await w.answer('Widzę wyniki');
  await w.says('Znalazłem 4 produkty.');

  // Pointing at a name: the page leaves the store in the middle and comes back.
  const pointing = (): Promise<void> => t.until('wskazywanie', () => run(store, `document.querySelector('[data-wc-overlay="pick"]') !== null`));
  await w.answer('Nie');
  await w.answer('Nazwa');
  await pointing();
  // Slow to come: a script started meanwhile must not end up in the page that arrives.
  await run(store, `location.href = 'https://${SSO}/login?wolno'`);
  await at('strona logowania w trakcie wskazywania', `https://${SSO}/login`);
  await sleep(3 * SETTLE_MS);
  t.equal('skrypty poza sklepem przy wskazywaniu', outside(), []);
  await w.says('Kliknij po lewej nazwę pierwszego produktu.');
  wc.navigationHistory.goBack();
  await at('powrót do wyników', `${HOME}szukaj`);
  await pointing();
  await click(store, '.nazwa');
  await w.says('Znalazłem 4 produkty.');

  // The guest who checks the login has no consent of the user's: refused there, the login counts as not checked.
  const before = t.requestsTo(SSO).length;
  await w.answer('Tak');
  await w.answer('Zgadza się');
  await w.answer('Sprawdź', 'ekran');
  await w.says('Znalazłem 4 produkty.');
  await w.answer('Tak');
  await w.says(NOTE_NO_LOGIN_MARKER);
  t.equal('żądania gościa do sklepu', t.requestsTo('sklep.test').filter((r) => r.session === '').length, 1);
  t.equal('żądania gościa poza sklep', t.requestsTo(SSO).length, before);
  t.equal('skrypty poza sklepem', outside(), []);
  t.equal('skrypty w sklepie', ran.length > 0, true);
  t.equal('pytania', t.questions.length, 2);
  await w.cancel();

  // The consent given to a wizard that saved nothing is gone: the old session does not take the user there.
  closedDown = true;
  const later = t.requestsTo(SSO).length;
  const next = await wizard(t);
  await next.says('Wklej adres hurtowni.');
  await next.answer('Dalej', 'sklep.test');
  await next.says(`Zaloguj się po lewej na stronie ${SSO}.`);
  t.equal('sesje żądań po nowej próbie', t.requestsTo(SSO).slice(later).map((r) => r.session), [folderOf('u-konto-test')]);
  await next.cancel();
});
