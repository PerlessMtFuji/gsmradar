// What the store wizard does with the pages of a store, tried on a real Electron with faked stores.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { BaseWindow, type BrowserWindow, session, type WebContents, type WebContentsView } from 'electron';
import { createStoreRegistry, recipeIdForHost } from '../core/recipeStore';
import { NONSENSE_QUERY } from '../core/teachChecks';
import { NOTE_NO_LOGIN_MARKER } from '../core/teachController';
import { awayMessage, MSG_ALREADY_KNOWN, MSG_FAILED, MSG_LOAD_FAILED, MSG_NO_RESULTS_SEARCH, MSG_POINT_AGAIN, MSG_POINT_FAILED, MSG_SAVE_FAILED, takenMessage } from '../core/teachFlow';
import type { StoreRecipe } from '../shared/recipe';
import { DEFAULT_SETTINGS } from '../shared/types';
import { storePartition } from './electronDriver';
import { type CheckTools, page, redirect, scenario, sleep } from './securityCheck';
import {
  ALLOW, CANCEL, checkPreview, click, diagnosticFiles, goTo, HOME, IN_BROWSER, keepLogin, LOGGED_IN, LOGGED_OUT, logIn, loginSeen, moved, opened, OTHER_TITLE,
  otherStore, pendingClears, press, question, run, SAVE, searched, searching, sessionFolder, SETTLE_MS, textOf,
} from './securityScenarios';
import { approvedOrigins } from './navGuard';
import { createProgramCleaner } from './programCleaner';
import { dataFile, isSelector, loadRecipes, readJson, saveRecipes } from './settings';
import { MSG_SESSION_BUSY, type StoreCleaner } from './storeCleaner';
import { openStoreWindow } from './storeWindows';
import type { TeachMode } from './teachTarget';
import { openTeachWindow } from './teachWindow';

interface Wizard {
  win: BaseWindow;
  /** The store page on the left, as it is now. */
  store(): WebContentsView;
  /** Waits until the panel says `text`. */
  says(text: string): Promise<void>;
  /** Waits until the panel no longer says `text`. */
  saysNoMore(text: string): Promise<void>;
  /** Types into the panel's field, when given, and clicks its button. */
  answer(label: string, typed?: string): Promise<void>;
  /** Cancels and waits until the window is gone. */
  cancel(): Promise<void>;
}

let ownCleaner: StoreCleaner | undefined;
let clicks = 0;

/** The real wizard with an empty list of stores, except `known` and `taught`. What it saves goes to the profile. */
async function wizard(t: CheckTools, o: { mode?: TeachMode; known?: string; taught?: StoreRecipe; cleaner?: StoreCleaner; save?: typeof saveRecipes } = {}): Promise<Wizard> {
  const registry = createStoreRegistry({
    builtIn: o.known ? [t.store({ homeUrl: o.known })] : [],
    load: () => (o.taught ? [o.taught] : []),
    save: o.save ?? saveRecipes,
  });
  const before = BaseWindow.getAllWindows();
  const cleaner = o.cleaner ?? (ownCleaner ??= createProgramCleaner(() => undefined));
  openTeachWindow({ registry, cleaner, getSettings: () => DEFAULT_SETTINGS }, o.mode ?? { kind: 'new' });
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
  const saysNoMore = (text: string): Promise<void> =>
    t.until(`panel bez „${text}”`, async () => {
      const said = await textOf(panel);
      return typeof said === 'string' && !said.includes(text);
    });
  const answer = async (label: string, typed?: string): Promise<void> => {
    if (typed !== undefined) await run(panel, `document.querySelector('input:not([name="name"])').value = ${JSON.stringify(typed)}`);
    // Asked again, a page that has clicked already only says so.
    const click = (clicks += 1);
    const clicked = `(() => {
      if (window.klikniete === ${click}) return true;
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent === ${JSON.stringify(label)} && !x.disabled);
      if (!b) return false;
      window.klikniete = ${click};
      b.click();
      return true;
    })()`;
    let asked = false;
    await t.until(`przycisk „${label}”`, () => {
      // The click that ends the wizard closes the panel too, often before it has answered.
      if (asked && win.isDestroyed()) return true;
      asked = true;
      return run(panel, clicked);
    });
  };
  return {
    win,
    store: () => views().find((v) => v !== panel)!,
    says,
    saysNoMore,
    answer,
    async cancel() {
      await answer('Przerwij dodawanie');
      await t.until('zamknięcie kreatora', () => win.isDestroyed());
    },
  };
}

/** Waits until a click on the store page points at something for the wizard. */
const pointing = (t: CheckTools, store: WebContentsView): Promise<void> =>
  t.until('wskazywanie', () => run(store, `document.querySelector('[data-wc-overlay="pick"]') !== null`));
async function pointAt(t: CheckTools, store: WebContentsView, selector: string): Promise<void> {
  await pointing(t, store);
  await click(store, selector);
}

const searchForm = '<form action="/szukaj"><input type="search" name="q"><button>Szukaj</button></form>';
const product = (name: string, i: number): string =>
  `<li class="produkt"><a class="nazwa" href="/p/${i}">${name} numer ${i}</a> <span class="cena">1${i},00 zł brutto</span></li>`;
/** What the faked store finds for `q`: four products, and none for the wizard's nonsense phrase. */
const results = (q: string): string =>
  `<main>${q === NONSENSE_QUERY ? '<p class="pusto">Brak wyników</p>' : `<ul>${[1, 2, 3, 4].map((i) => product(q, i)).join('')}</ul>`}</main>`;

/** From the first reading to the summary; the store shows its VAT. */
async function confirmAll(w: Wizard): Promise<void> {
  await w.says('Znalazłem 4 produkty.');
  await w.answer('Tak');
  await w.answer('Zgadza się');
  await w.answer('Sprawdź', 'ekran');
  await w.says('Znalazłem 4 produkty.');
  await w.answer('Tak');
  await w.says('Wszystko sprawdzone.');
}

/** A script the program ran in a page: with where the page was, and its answer once it had run. */
interface Ran {
  url: string;
  code: string;
  answer?: unknown;
}

/** Writes down every script the program runs in the page, before it runs and once it has. */
function recordScripts(wc: WebContents): Ran[] {
  const ran: Ran[] = [];
  const record =
    <A extends unknown[]>(original: (...args: A) => Promise<unknown>) =>
    async (...args: A): Promise<unknown> => {
      const code = JSON.stringify(args).slice(0, 60);
      ran.push({ url: wc.getURL(), code });
      let answer: unknown;
      try {
        return (answer = await original.apply(wc, args));
      } finally {
        if (!wc.isDestroyed()) ran.push({ url: wc.getURL(), code, answer });
      }
    };
  wc.executeJavaScript = record(wc.executeJavaScript) as typeof wc.executeJavaScript;
  wc.executeJavaScriptInIsolatedWorld = record(wc.executeJavaScriptInIsolatedWorld) as typeof wc.executeJavaScriptInIsolatedWorld;
  return ran;
}

const folderOf = (storeId: string): string => storePartition(storeId).replace('persist:', '');

/** A store the user taught the program before. */
const recipeOf = (host: string, name: string): StoreRecipe => ({
  version: 1, id: recipeIdForHost(`https://${host}/`), name, homeUrl: `https://${host}/`, loginUrl: `https://${host}/`, taughtAt: '2026-12-29',
  currency: 'PLN', vatMode: 'brutto', search: { kind: 'url', template: `https://${host}/szukaj?q={query}` }, card: '.produkt',
  fields: { title: { selector: '.nazwa' }, url: { selector: 'a', attr: 'href' }, price: { selector: '.cena' } },
  empty: { unsure: true }, login: { mode: 'none' }, priceRate: 1,
});

const cookiesOf = async (id: string): Promise<number> => (await session.fromPartition(storePartition(id)).cookies.get({})).length;

scenario('kreator-przeniesienie', async (t) => {
  const NEW = 'sklep.com.test';
  const cookie = `<script>document.cookie = 'wizyta=PROBA; max-age=9999'</script>`;
  t.site('sklep.test', () => redirect(`http://${NEW}/start`));
  t.site('skrypt.test', () => page(`${cookie}<script>location.href = 'https://${NEW}/'</script>`));
  // Its script opens another page of the store, and only that one, after a while, sends the user on.
  t.site('powolny.test', async (url) => {
    if (url.pathname === '/') return page(`${cookie}<script>location.href = '/pl'</script>`);
    await sleep(1200);
    return redirect(`https://${NEW}/`);
  });
  t.site(NEW, () => page(`${cookie}nowy sklep`, 'Nowy sklep'));

  for (const [address, id] of [['sklep.test', 'u-sklep-test'], ['skrypt.test', 'u-skrypt-test'], ['powolny.test', 'u-powolny-test']] as const) {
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
  const taught = recipeOf('stary.test', 'Stary');
  await t.until('koniec czyszczenia', () => !ownCleaner!.busy(taught.id));
  const again = await wizard(t, { mode: { kind: 'reteach', id: taught.id }, taught });
  await again.says('Zaloguj się po lewej na stronie stary.test.');
  await t.until('powód w pustej stronie', async () => (await textOf(again.store())) === `Stary: ${moved('znany.test')}`);
  t.equal('pytanie', t.questions.map((q) => q.message), [question('znany.test').replace('Sklep', 'Stary')]);
  t.equal('tytuł uczenia od nowa', again.win.getTitle(), 'Naucz od nowa — Stary');
  t.equal('żądania bez zgody', t.requestsTo('znany.test'), []);
  t.equal('żądania http', t.requests.filter((r) => !r.url.startsWith('https:')), []);

  // Let through, the page is still not the store's: the wizard says so instead of waiting in silence.
  // Its page is empty, has no origin of its own and wants to go on: not even the reason is written in it.
  t.onQuestion((q) => (q.message.includes('znany.test') ? ALLOW : CANCEL));
  const sandboxed = { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': 'sandbox allow-scripts' };
  t.site('znany.test', () => new Response(page(`<script>location.href = 'https://obcy.test/'</script>`), { headers: sandboxed }));
  await press(again.store());
  goTo(again.store(), taught.homeUrl);
  await t.until('nowy adres po zgodzie', () => again.store().webContents.getURL() === 'https://znany.test/');
  await t.until('pytanie o dalszy adres', () => t.questions.at(-1)?.message.includes('obcy.test'));
  await sleep(SETTLE_MS);
  t.equal('tekst obcej strony', await textOf(again.store()), '');
  await again.answer('Jestem zalogowany');
  await again.answer('Dalej', 'bateria');
  await again.says(awayMessage('znany.test', true));
  // The wizard stays open on purpose: the program must be able to end like this without crashing.
});

scenario('kreator-sso', async (t) => {
  const SSO = 'konto.test';
  let closedDown = false;
  let expired = false;
  t.site('sklep.test', (url, request) => {
    if (closedDown) return redirect(`https://${SSO}/`);
    const q = url.searchParams.get('q') ?? '';
    // Only somebody logged in sees results; a guest is sent to log in.
    if (url.pathname === '/logowanie' || (url.pathname === '/szukaj' && (expired || request.session === ''))) return redirect(`https://${SSO}/login`);
    if (url.pathname !== '/szukaj') return page(`<a id="zaloguj" href="/logowanie">Zaloguj</a>${searchForm}`, 'Sklep');
    return page(searchForm + results(q));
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
  const outside = (): Ran[] => ran.filter((r) => !r.url.startsWith(HOME));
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

  // The wizard goes on while the login page is shown: it reads, points at and marks nothing there.
  await w.answer('Jestem zalogowany');
  await w.says('Wpisz część');
  await w.answer('Dalej', 'bateria');
  await w.says('Kliknij po lewej pole wyszukiwania.');
  await w.says(awayMessage(SSO, false));
  await sleep(SETTLE_MS);
  t.equal('skrypty poza sklepem', outside(), []);

  await click(store, '#wejdz button');
  await at('powrót do sklepu', `${HOME}konto`);
  t.equal('tytuł po powrocie', w.win.getTitle(), 'sklep.test — Dodaj hurtownię');
  await w.saysNoMore('Po lewej jest strona');

  // The login ran out: the search ends up on the login page, which is not read either.
  expired = true;
  await pointAt(t, store, '[name=q]');
  await w.says(MSG_NO_RESULTS_SEARCH);
  await at('strona logowania zamiast wyników', `https://${SSO}/login`);
  t.equal('skrypty poza sklepem po wysłaniu szukania', outside(), []);
  expired = false;
  await click(store, '#wejdz button');
  await at('powrót do sklepu', `${HOME}konto`);
  // The part typed before is still in the panel.
  await w.answer('Dalej');
  await pointAt(t, store, '[name=q]');
  await w.says('Czy po lewej widać wyniki dla „bateria”?');
  t.equal('adres wyników', wc.getURL(), `${HOME}szukaj?q=bateria`);
  await w.answer('Widzę wyniki');
  await w.says('Znalazłem 4 produkty.');

  // Pointing at a name: the page leaves the store in the middle and comes back.
  await w.answer('Nie');
  await w.answer('Nazwa');
  await pointing(t, store);
  // Slow to come: a script started meanwhile must not end up in the page that arrives.
  goTo(store, `https://${SSO}/login?wolno`);
  await at('strona logowania w trakcie wskazywania', `https://${SSO}/login`);
  await sleep(3 * SETTLE_MS);
  t.equal('skrypty poza sklepem przy wskazywaniu', outside(), []);
  await w.says('Kliknij po lewej nazwę pierwszego produktu.');
  wc.navigationHistory.goBack();
  await at('powrót do wyników', `${HOME}szukaj`);
  await pointAt(t, store, '.nazwa');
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

/** What `look` gives, or null when what it looks at is gone, or on its way out: Windows then refuses instead. */
function unlessGone<T>(look: () => T): T | null {
  try {
    return look();
  } catch {
    return null;
  }
}

/** Every file below `folder`; the ones the running program keeps to itself are left out, by name, unless they are empty. */
async function filesOf(folder: string, again = 5): Promise<{ read: { path: string; bytes: Buffer }[]; locked: string[] }> {
  const read: { path: string; bytes: Buffer }[] = [];
  const locked: string[] = [];
  // Databases tidy up at the start: what a vanished file held may be in a new one that is not on the list, so all is read anew.
  const anew = async (gone: string): ReturnType<typeof filesOf> => {
    if (again === 0) throw new Error(`pliki profilu wciąż znikają: ${relative(folder, gone)}`);
    await sleep(50);
    return filesOf(folder, again - 1);
  };
  const entries = unlessGone(() => readdirSync(folder, { recursive: true, withFileTypes: true }));
  if (!entries) return anew(folder);
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const bytes = unlessGone(() => readFileSync(path));
    if (bytes) {
      read.push({ path, bytes });
      continue;
    }
    const left = unlessGone(() => statSync(path));
    if (!left) return anew(path);
    if (left.size > 0) locked.push(relative(folder, path));
  }
  return { read, locked };
}

scenario('kreator-otp', async (t) => {
  /** Stands for a one-time code; nothing else in the program or the page looks like it. */
  const MARKER = 'KOD918273PROBA';
  const holding = async (): Promise<string[]> => {
    const holds = (b: Buffer): boolean => b.includes(MARKER) || b.includes(Buffer.from(MARKER, 'utf16le'));
    return (await filesOf(t.profile)).read.filter((f) => holds(f.bytes)).map((f) => f.path);
  };
  if (t.start === 2) {
    // The first start has ended, so whatever it had in memory is on the disk.
    t.equal('zapisana hurtownia', loadRecipes().map((r) => [r.id, r.search]), [['u-sklep-test', { kind: 'url', template: `${HOME}szukaj?q={query}` }]]);
    t.equal('pliki z kodem', await holding(), []);
    // Only the graphics cache of this start is out of reach.
    t.equal('pliki nie do odczytania', (await filesOf(t.profile)).locked.filter((name) => name !== 'lockfile' && !name.startsWith('GPUPersistentCache')), []);
    return;
  }

  // The code form never sends anything by itself, and has no `autocomplete` to tell what it is. The page copies what is
  // typed into the attribute and into an editable frame, as frameworks do, and counts the elements it is asked to make.
  // It stands away from the login: a field right next to a password would be refused.
  const codeForm = `<div><div><div><form id="kod" onsubmit="event.preventDefault(); window.wyslane = (window.wyslane ?? 0) + 1">
      <input name="otp" oninput="this.setAttribute('value', this.value); document.querySelector('#kopia').textContent = this.value"><button>OK</button></form></div></div></div>
    <form id="logowanie" onsubmit="event.preventDefault(); window.zalogowane = (window.zalogowane ?? 0) + 1">
      <input type="password" name="haslo"><button>Zaloguj</button></form>
    <div id="kopia" contenteditable="true"></div><noscript><img src="/bez-skryptow.png"></noscript><sklep-licznik></sklep-licznik>
    <script>customElements.define('sklep-licznik', class extends HTMLElement {
      constructor() { super(); window.zrobione = (window.zrobione ?? 0) + 1; }
    });</script>`;
  const strict = `<meta http-equiv="content-security-policy" content="require-trusted-types-for 'script'">`;
  t.site('sklep.test', (url) =>
    page(searchForm + codeForm + (url.pathname === '/szukaj' ? results(url.searchParams.get('q') ?? '') : ''), 'Sklep').replace('<title>', `${strict}<title>`),
  );
  const w = await wizard(t);
  await w.says('Wklej adres hurtowni.');
  await w.answer('Dalej', 'sklep.test');
  await w.says('Zaloguj się po lewej');
  await w.answer('Jestem zalogowany');
  await w.says('Wpisz część');
  const store = w.store();
  const wc = store.webContents;
  const ran = recordScripts(wc);
  // Keys go only to a page with the focus, and this window must not take it from the user.
  wc.debugger.attach();
  await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  /** The user types the code and presses Enter: real input events, as from a keyboard. */
  const typeCode = async (field = '[name=otp]'): Promise<void> => {
    await run(store, `document.querySelector('${field}').select()`);
    for (const keyCode of MARKER) wc.sendInputEvent({ type: 'char', keyCode });
    await t.until('kod w polu strony', () => run(store, `document.querySelector('${field}').value === ${JSON.stringify(MARKER)}`));
    for (const type of ['rawKeyDown', 'char', 'keyUp'] as const) wc.sendInputEvent({ type, keyCode: 'Enter' });
  };
  await typeCode();
  await t.until('Enter w polu strony', () => run(store, 'window.wyslane === 1'));
  await w.answer('Dalej', 'bateria');
  await w.says('Kliknij po lewej pole wyszukiwania.');
  // While the wizard waits for a click, Enter counts as one on the button of that form, and it is no search field.
  await pointing(t, store);
  await typeCode();
  await w.says(MSG_POINT_AGAIN);
  // Even pointed at by mistake, the field with the code only gets the phrase, and nothing happens.
  await pointAt(t, store, '[name=otp]');
  await w.says('Czy po lewej widać wyniki dla „bateria”?');
  t.equal('fraza w polu', await run(store, `document.querySelector('[name=otp]').value`), 'bateria');
  await typeCode();
  await w.answer('Nic się nie stało');
  await w.says('Kliknij po lewej przycisk, który uruchamia szukanie.');
  // The same with a login: its button is never taken for the one that searches.
  await pointing(t, store);
  await typeCode('[name=haslo]');
  await w.says(MSG_POINT_AGAIN);
  t.equal('wysłane logowania', await run(store, 'window.zalogowane ?? 0'), 0);
  for (let miss = 1; miss < 3; miss += 1) {
    await pointAt(t, store, '[name=otp]');
    await sleep(SETTLE_MS);
  }
  await w.says(MSG_POINT_FAILED.button);
  await typeCode();
  await w.answer('Dalej');
  await pointAt(t, store, '[name=q]');
  await w.says('Czy po lewej widać wyniki dla „bateria”?');
  // The code is on the page that is read now, also where the page itself has copied it.
  await typeCode();
  t.equal('kod w kodzie strony', String(await run(store, 'document.documentElement.outerHTML')).split(MARKER).length, 3);
  const before = ran.length;
  await w.answer('Widzę wyniki');
  await w.says('Znalazłem 4 produkty.');
  const taken = ran.slice(before).filter((r) => String(r.answer).startsWith('<html')).map((r) => String(r.answer));
  t.equal('odczytane strony', taken.length, 1);
  t.equal('strona bez kodu, reszta na miejscu', ['name="otp"', '<noscript><img src="/bez-skryptow.png"></noscript>', 'bateria numer 1', MARKER].map((x) => taken[0]!.includes(x)), [true, true, true, false]);
  t.equal('elementy zrobione przez stronę', await run(store, 'window.zrobione'), 1);
  await confirmAll(w);
  await w.answer('Dodaj hurtownię');
  await t.until('zapis hurtowni', () => loadRecipes().length > 0 && w.win.isDestroyed());
  t.equal('odpowiedzi skryptów z kodem', ran.filter((r) => JSON.stringify(r.answer ?? null).includes(MARKER)).map((r) => r.code), []);

  const guest = t.requests.filter((r) => r.session === '');
  t.equal('próba gościa', guest.map((r) => r.url), [`${HOME}szukaj?q=bateria`]);
  t.equal('żądania z kodem', t.requests.filter((r) => decodeURIComponent(r.url + r.body).includes(MARKER)), []);
  t.equal('konsola z kodem', t.console.filter((line) => line.includes(MARKER)), []);
  t.startAgain();
});

scenario('stores-json-po-restarcie', async (t) => {
  /** Stands for what a login leaves in the addresses. Plain letters: it must go because of where it is, not how it looks. */
  const MARKER = 'ZnakPoLogowaniu';
  // Held here: a promise nobody holds would be dropped, and the answer with it.
  const never = new Promise<Response>(() => undefined);
  t.site('sklep.test', (url, request) => {
    const q = url.searchParams.get('q') ?? '';
    const guest = request.session === '';
    switch (url.pathname) {
      case '/logowanie':
        return page('<form id="wejdz" method="post" action="/wejdz"><input name="login"><input type="password" name="haslo"><button>OK</button></form><img src="/wolny.png">');
      case '/wolny.png':
        return never; // so the login page never finishes loading
      case '/wejdz':
        return redirect(`/callback?code=${MARKER}#${MARKER}`);
      case '/szukaj':
        if (!guest && !url.searchParams.has('sid')) return redirect(`/szukaj?q=${encodeURIComponent(q)}&sid=${MARKER}#${MARKER}`);
        return page((guest ? '' : '<a class="wyloguj" href="/wyloguj">Wyloguj</a>') + searchForm + results(q));
      default:
        return page(`<a id="zaloguj" href="/logowanie?back=x">Zaloguj</a>${searchForm}`, 'Sklep');
    }
  });
  // Read before loadRecipes, which would clean the file.
  const checkFile = (): void => t.equal('stores.json ze znacznikiem', readFileSync(dataFile('stores.json'), 'utf8').includes(MARKER), false);

  if (t.start === 2) {
    checkFile();
    const registry = createStoreRegistry({ builtIn: [], load: loadRecipes, save: saveRecipes, isSelector });
    const store = registry.find('u-sklep-test');
    if (!store) throw new Error('nie ma zapisanej hurtowni');
    t.equal('strona logowania', store.loginUrl, `${HOME}logowanie`);
    const { status } = await searched(t, store);
    t.equal('wynik szukania', [status?.kind, status?.kind === 'ok' && status.count], ['ok', 4]);
    t.equal('wysłane szukanie', t.requests[0]?.url, `${HOME}szukaj?q=lcd`);
    return;
  }

  const w = await wizard(t);
  await w.says('Wklej adres hurtowni.');
  await w.answer('Dalej', 'sklep.test');
  await w.says('Zaloguj się po lewej');
  const store = w.store();
  const wc = store.webContents;
  const ran = recordScripts(wc);
  await click(store, '#zaloguj');
  await t.until('strona logowania', () => wc.getURL() === `${HOME}logowanie?back=x` && t.requests.some((r) => r.url === `${HOME}wolny.png`));
  // A person needs longer than this to type a password.
  await sleep(SETTLE_MS);
  t.equal('strona logowania jeszcze się ładuje', wc.isLoadingMainFrame(), true);
  await click(store, '#wejdz button');
  // The program looks at the page after the login too, before the user answers.
  const callback = `${HOME}callback?code=${MARKER}#${MARKER}`;
  await t.until('sprawdzenie strony po logowaniu', () => ran.some((r) => r.url === callback && r.answer !== undefined));
  await w.answer('Jestem zalogowany');
  await w.says('Wpisz część');
  await w.answer('Dalej', 'bateria');
  await pointAt(t, store, '[name=q]');
  await w.says('Czy po lewej widać wyniki dla „bateria”?');
  t.equal('adres wyników', wc.getURL(), `${HOME}szukaj?q=bateria&sid=${MARKER}#${MARKER}`);
  await w.answer('Widzę wyniki');
  await confirmAll(w);
  await w.answer('Dodaj hurtownię');
  await t.until('zapis hurtowni', () => existsSync(dataFile('stores.json')) && w.win.isDestroyed());

  checkFile();
  const saved = loadRecipes().map((r) => [r.homeUrl, r.loginUrl, r.search]);
  t.equal('zapisane adresy', saved, [[HOME, `${HOME}logowanie`, { kind: 'url', template: `${HOME}szukaj?q={query}` }]]);
  t.equal('żądania gościa', t.requests.filter((r) => r.session === '').map((r) => r.url), [`${HOME}szukaj?q=bateria`]);
  t.equal('konsola ze znacznikiem', t.console.filter((line) => line.includes(MARKER)), []);
  t.startAgain();
});

scenario('kreator-lupa', async (t) => {
  /** A page whose search box is drawn only once the magnifier is clicked; `then` is its script from there on. */
  const body = (then: string): string => `<span id="lupa">szukaj</span><div id="miejsce"></div><script>
    const search = () => {
      const q = document.querySelector('[name=fraza]').value;
      if (q) location.href = '/szukaj?q=' + encodeURIComponent(q);
    };
    document.querySelector('#lupa').addEventListener('click', () => {
      if (!document.querySelector('.ramka')) {
        document.querySelector('#miejsce').innerHTML = '<div class="ramka"><input name="fraza"><span class="strzalka">OK</span></div>';
        ${then}
      }
    });
  </script>`;
  // Only a click on the arrow searches; in the other store a second click on the magnifier does.
  const stores = {
    'strzalka.test': { body: body(`document.querySelector('.strzalka').addEventListener('click', search);`), button: '.strzalka' },
    'lupa.test': { body: body(`document.querySelector('#lupa').addEventListener('click', search);`), button: '#lupa' },
  };
  for (const [host, { body, button }] of Object.entries(stores)) {
    const home = `https://${host}/`;
    t.site(host, (url) => page(url.pathname === '/szukaj' ? results(url.searchParams.get('q') ?? '') : body, 'Sklep'));
    const w = await wizard(t);
    await w.says('Wklej adres hurtowni.');
    await w.answer('Dalej', host);
    await w.says('Zaloguj się po lewej');
    await w.answer('Ta hurtownia nie wymaga logowania');
    const store = w.store();
    await click(store, '#lupa');
    await w.answer('Dalej', 'bateria');
    await pointAt(t, store, '.ramka');
    await w.says('Czy po lewej widać wyniki dla „bateria”?');
    t.equal('adres bez przycisku', store.webContents.getURL(), home);
    await w.answer('Nic się nie stało');
    await w.says('Kliknij po lewej przycisk, który uruchamia szukanie.');
    await pointAt(t, store, button);
    await w.says('Czy po lewej widać wyniki dla „bateria”?');
    t.equal('żądania do pierwszych wyników', t.requestsTo(host).map((r) => r.url), [home, `${home}szukaj?q=bateria`]);
    await w.answer('Widzę wyniki');
    await confirmAll(w);
    await w.answer('Dodaj hurtownię');
    await t.until('zapis hurtowni', () => loadRecipes().some((r) => r.homeUrl === home) && w.win.isDestroyed());
    t.equal('zapisane szukanie', loadRecipes().map((r) => r.search), [{ kind: 'url', template: `${home}szukaj?q={query}` }]);
  }
});

scenario('kreator-diagnostyka', async (t) => {
  const SSO = 'konto.test';
  const SAVE_PAGE = 'Zapisz stronę do diagnostyki';
  // Nothing here can be read as a product, wherever the user points.
  t.site('sklep.test', () => page(`${searchForm}<p id="nic" class="ze-sklepu">nic tu nie ma</p>`, 'Sklep'));
  t.site(SSO, () => page('<p class="z-logowania">login</p>'));
  const w = await wizard(t);
  await w.says('Wklej adres hurtowni.');
  await w.answer('Dalej', 'sklep.test');
  await w.says('Zaloguj się po lewej');
  await w.answer('Ta hurtownia nie wymaga logowania');
  await w.answer('Dalej', 'bateria');
  const store = w.store();
  await pointAt(t, store, '[name=q]');
  await w.answer('Widzę wyniki');
  let over = false;
  const failed = w.says(MSG_FAILED).finally(() => (over = true));
  failed.catch(() => undefined); // reported below
  while (!over) {
    await click(store, '#nic');
    await sleep(100);
  }
  await failed;

  // The page goes to another site while the user looks at the preview: what they saw is what is saved.
  t.onQuestion(async (q) => {
    if (!q.buttons.includes(SAVE)) return ALLOW;
    await press(store);
    goTo(store, `https://${SSO}/login`);
    await t.until('strona logowania', () => store.webContents.getURL().startsWith(`https://${SSO}/`) && !store.webContents.isLoading());
    return SAVE;
  });
  await w.answer(SAVE_PAGE);
  await t.until('zapis strony', () => t.shownFiles.length > 0);
  checkPreview(t, t.questions[0], 'sklep.test');
  const saved = [...diagnosticFiles(t).values()];
  t.equal('zapisana strona', saved.map((text) => [text.includes('"ze-sklepu"'), text.includes('z-logowania'), text.includes(SSO)]), [[true, false, false]]);

  // The page of another site is not saved, and nobody is asked.
  const asked = t.questions.length;
  await w.answer(SAVE_PAGE);
  await sleep(2 * SETTLE_MS);
  t.equal('pytania na obcej stronie', t.questions.length, asked);
  t.equal('zapisy na obcej stronie', diagnosticFiles(t).size, 1);
  await w.cancel();
});

scenario('kreator-porzucony', async (t) => {
  const NOT_CLEARED = 'Nie udało się wyczyścić wszystkiego. Program dokończy to przy następnym uruchomieniu.';
  const ID = 'u-sklep-test';
  const cleaner = createProgramCleaner(() => undefined);
  const address = async (host: string): Promise<Wizard> => {
    const w = await wizard(t, { cleaner });
    await w.says('Wklej adres hurtowni.');
    await w.answer('Dalej', host);
    return w;
  };
  t.site('sklep.test', (url) => page(url.pathname === '/konto' ? keepLogin : ''));
  /** The wizard on the store's page, with the login in its session. */
  const loggedIn = async (opening = address('sklep.test')): Promise<Wizard> => {
    const w = await opening;
    await w.says('Zaloguj się po lewej');
    t.equal('nowa sesja', await loginSeen(w.store()), LOGGED_OUT);
    goTo(w.store(), `${HOME}konto`);
    await t.until('zalogowanie', async () => w.store().webContents.getURL() === `${HOME}konto` && (await loginSeen(w.store())) === LOGGED_IN);
    return w;
  };
  t.onQuestion(() => 'OK');

  if (t.start === 1) {
    // Closed with the cross: the session goes, once, and the list of what is left is empty again.
    const ses = session.fromPartition(storePartition(ID));
    const { clearStorageData } = ses;
    let wiped = 0;
    ses.clearStorageData = (o) => ((wiped += 1), clearStorageData.call(ses, o));
    const closed = await loggedIn();
    closed.win.close();
    t.equal('zapisane przed czyszczeniem', [cleaner.busy(ID), pendingClears()], [true, [ID]]);
    await t.until('koniec czyszczenia', () => !cleaner.busy(ID));
    await sleep(SETTLE_MS);
    t.equal('po porzuceniu', [await cookiesOf(ID), wiped, pendingClears(), t.questions], [0, 1, [], []]);

    // An address typed again while its session is still being cleared waits for that, and for nothing else.
    for (const host of ['pada.test', 'tez-pada.test']) t.site(host, () => redirect('https://192.168.0.1/'));
    let release = (): void => undefined;
    const slow = session.fromPartition(storePartition('u-pada-test'));
    slow.clearAuthCache = () => new Promise((resolve) => (release = resolve));
    const waiting = await address('pada.test');
    await waiting.says(MSG_LOAD_FAILED);
    await waiting.answer('Dalej', 'tez-pada.test');
    await t.until('druga próba', () => t.requestsTo('tez-pada.test').length > 0);
    await waiting.says(MSG_LOAD_FAILED);
    t.site('pada.test', () => page('już działa'));
    const before = t.requestsTo('pada.test').length;
    await waiting.answer('Dalej', 'pada.test');
    await sleep(2 * SETTLE_MS);
    t.equal('przed końcem czyszczenia', [cleaner.busy('u-pada-test'), t.requestsTo('pada.test').length, waiting.win.getTitle()], [true, before, 'Dodaj hurtownię']);
    release();
    await waiting.says('Zaloguj się po lewej na stronie pada.test.');
    slow.clearAuthCache = async () => undefined;
    await waiting.cancel();
    await t.until('koniec czyszczenia', () => !cleaner.busy('u-pada-test'));

    // A session that could not be cleared: the user hears of it, and nothing opens there until the restart.
    const failing = await loggedIn();
    ses.clearStorageData = () => Promise.reject(new Error('zajęte'));
    await failing.cancel();
    await t.until('komunikat o błędzie', () => t.questions.length === 1);
    t.equal('komunikat', t.questions[0]?.message, NOT_CLEARED);
    const requests = t.requestsTo('sklep.test').length;
    const refused = await address('sklep.test');
    await refused.says(MSG_SESSION_BUSY);
    await sleep(SETTLE_MS);
    t.equal('żądania do zajętej sesji', t.requestsTo('sklep.test').length, requests);
    // Its own window does not open either, and says why.
    t.equal('okno zajętej hurtowni', openStoreWindow(t.store({ id: ID })), null);
    t.equal('powód', t.questions.slice(1).map((q) => q.message), [`Sklep: ${MSG_SESSION_BUSY}`]);
    await refused.answer('Dalej', 'pada.test');
    await refused.says('Zaloguj się po lewej na stronie pada.test.');
    await refused.cancel();
    await t.until('koniec czyszczenia', () => !cleaner.busy('u-pada-test'));
    t.equal('do dokończenia', pendingClears(), [ID]);
    t.startAgain();
    return;
  }

  t.equal('po restarcie', [pendingClears(), sessionFolder(ID)], [[ID], true]);
  t.equal('niedokończone', [cleaner.finishPending(() => false), pendingClears(), sessionFolder(ID)], [[], [], false]);
  const again = await loggedIn();
  if (t.start === 2) {
    // The program dies the moment the wizard is closed: what is to be cleared is on the disk already.
    again.win.on('closed', () => t.crash());
    again.win.close();
    await sleep(SETTLE_MS);
  }
  await again.cancel();
  await t.until('koniec czyszczenia', () => !cleaner.busy(ID));

  // The same store taught again: its wizard is a page like any other, and goes before the session is cleared.
  const taught = { cleaner, mode: { kind: 'reteach', id: ID }, taught: recipeOf('sklep.test', 'Sklep') } as const;
  const reteaching = await loggedIn(wizard(t, taught));
  const { webContents } = reteaching.store();
  const clearing = cleaner.clear(ID);
  await t.until('zamknięcie kreatora', () => reteaching.win.isDestroyed());
  t.equal('wyczyszczone', await clearing, true);
  await sleep(SETTLE_MS);
  t.equal('po czyszczeniu', [webContents.isDestroyed(), await cookiesOf(ID)], [true, 0]);
});

scenario('kreator-przerwany', async (t) => {
  const ID = 'u-sklep-test';
  const reserved = (): unknown => readJson(dataFile('wizard-sessions.json'));
  const cleaner = createProgramCleaner(() => undefined);
  let atFirstRequest: unknown;
  t.site('sklep.test', (url) => {
    atFirstRequest ??= reserved();
    if (url.pathname === '/konto') return page(keepLogin);
    return page(searchForm + (url.pathname === '/szukaj' ? results(url.searchParams.get('q') ?? '') : ''), 'Sklep');
  });
  const address = async (o: Parameters<typeof wizard>[1] = {}): Promise<Wizard> => {
    const w = await wizard(t, { cleaner, ...o });
    await w.says('Wklej adres hurtowni.');
    await w.answer('Dalej', 'sklep.test');
    return w;
  };

  if (t.start === 1) {
    const w = await address();
    await w.says('Zaloguj się po lewej');
    t.equal('zapisane przed pierwszym żądaniem', atFirstRequest, [ID]);
    goTo(w.store(), `${HOME}konto`);
    await t.until('zalogowanie', async () => w.store().webContents.getURL() === `${HOME}konto` && (await loginSeen(w.store())) === LOGGED_IN);
    await w.store().webContents.session.cookies.flushStore();
    // With the wizard still open: nothing had the time to clear anything.
    t.crash();
    await sleep(SETTLE_MS);
  }

  if (t.start === 2) {
    t.equal('po przerwaniu', [reserved(), sessionFolder(ID)], [[ID], true]);
    t.equal('sprzątanie', [cleaner.finishPending(() => false), reserved(), sessionFolder(ID)], [[], [], false]);

    // An address that would share the session of a store on the list opens nothing.
    const taken = await wizard(t, { cleaner, taught: recipeOf('a-b.test', 'Pierwsza') });
    await taken.says('Wklej adres hurtowni.');
    await taken.answer('Dalej', 'a.b.test');
    await taken.says(takenMessage('Pierwsza'));
    t.equal('żądania do podobnego adresu', t.requestsTo('a.b.test'), []);
    await taken.cancel();

    // The disk refuses the list once: the wizard stays, says so, and saves on the second try.
    let refusals = 1;
    const w = await address({
      save: (list) => {
        if (refusals-- > 0) throw new Error('dysk pełny');
        saveRecipes(list);
      },
    });
    await w.says('Zaloguj się po lewej');
    await w.answer('Ta hurtownia nie wymaga logowania');
    await w.answer('Dalej', 'bateria');
    await pointAt(t, w.store(), '[name=q]');
    await w.answer('Widzę wyniki');
    await confirmAll(w);
    await w.answer('Dodaj hurtownię');
    await w.says(MSG_SAVE_FAILED);
    t.equal('po nieudanym zapisie', [w.win.isDestroyed(), loadRecipes(), reserved()], [false, [], [ID]]);
    await w.answer('Dodaj hurtownię');
    await t.until('zapis hurtowni', () => w.win.isDestroyed());
    t.equal('po zapisie', [loadRecipes().map((r) => r.id), reserved(), cleaner.busy(ID)], [[ID], [], false]);
    // As if the program had ended right after the save, before it crossed the session off.
    t.equal('ponowny wpis', cleaner.reserve(ID), true);
    t.startAgain();
    return;
  }

  t.equal('sesja zapisanej hurtowni', [cleaner.finishPending((id) => loadRecipes().some((r) => r.id === id)), reserved(), sessionFolder(ID)], [[], [], true]);
});

scenario('druga-hurtownia-nietknieta', async (t) => {
  let release = (): void => undefined;
  const results = new Promise<void>((resolve) => (release = resolve));
  t.site('sklep.test', (url) => page(url.pathname === '/konto' ? keepLogin : ''));
  t.site('inna.test', async (url) => {
    if (url.pathname === '/szukaj') await results;
    return page(url.pathname === '/konto' ? keepLogin : url.pathname === '/szukaj' ? '<p class="produkt">x</p>' : '');
  });
  t.site('trzecia.test', () => page('trzecia'));
  const price = { amount: 1, currency: 'PLN', vatMode: 'brutto', text: '1 zł' } as const;
  const other = {
    ...otherStore(t),
    extract: () => [{ storeId: 'inna', title: 'x', price, availabilityText: '', inStock: null, url: 'https://inna.test/p/1' }],
  };
  const store = t.store();
  const { cleaner, search, updates } = searching([store, other]);
  if (t.start === 2) {
    t.equal('niedokończone', cleaner.finishPending(), []);
    t.equal('logowanie', await loginSeen(await opened(t)), LOGGED_OUT);
    t.equal('logowanie w innej hurtowni', await loginSeen(await opened(t, other, OTHER_TITLE)), LOGGED_IN);
    return;
  }

  await logIn(t, store);
  const win: BrowserWindow = await logIn(t, other, OTHER_TITLE);
  const w = await wizard(t, { cleaner });
  await w.says('Wklej adres hurtowni.');
  await w.answer('Dalej', 'trzecia.test');
  await w.says('Zaloguj się po lewej');
  const consents = [store, other].map((s) => approvedOrigins(s.id).add('https://konto.test'));
  search.search('lcd');
  await t.until('szukanie w innej hurtowni', () => t.requests.some((r) => r.url === 'https://inna.test/szukaj'));

  t.equal('wyczyszczone', await cleaner.clear(store.id), true);
  release();
  await t.until('wynik innej hurtowni', () => updates.some((u) => u.storeId === 'inna' && u.status.kind === 'ok'));
  t.equal('okno innej hurtowni', [win.isDestroyed(), win.webContents.getURL(), await loginSeen(win)], [false, 'https://inna.test/konto', LOGGED_IN]);
  t.equal('kreator innej hurtowni', [w.win.isDestroyed(), w.store().webContents.getURL()], [false, 'https://trzecia.test/']);
  t.equal('zgody', consents.map((c) => c.size), [0, 1]);
  t.startAgain();
});
