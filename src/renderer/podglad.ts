// Preview of the main window in a plain browser (vite), with a stubbed `window.api`. Never shipped:
// it is not an input of electron.vite.config.ts.
//
//   podglad.html              the window as it starts, 8 stores selected
//   podglad.html?szukaj       results on screen at once (for a static screenshot)
//   podglad.html?szukaj&zwin  replacements collapsed, used parts opened
//   podglad.html?szukaj&ustawienia   settings opened over the results
//   podglad.html?szukaj&kolor        a colour toggle pressed
//   podglad.html?szukaj&fokus=<css>  keyboard focus put on the first match
//   podglad.html?szukaj&logowanie    six stores ask for a login
//   podglad.html?szukaj&dlugie       about 80 more offers, for scrolling
//   podglad.html?szukaj&duzo         14 more stores selected, for the long lists in the settings
//   podglad.html?puste        the first run: the program's own 23 stores, none selected. GSMOK answers as to a guest and
//                             CCS Online asks for a login, until "Zaloguj" is clicked and the search repeated
//   podglad.html?pasek        an update is ready and the counter is announced (also with ?szukaj&ustawienia)
//   podglad.html?pasek=strona a newer version waits on its release page instead
//
// Without ?szukaj a search typed by hand answers over about two seconds, as the stores would.

import { adapters } from '../adapters';
import { createStoreRegistry, sanitizeSupported } from '../core/recipeStore';
import { storeInfos } from '../core/storeInfo';
import type { Api, StoreInfo, UpdateState } from '../shared/api';
import type { ShippingInfo } from '../shared/shipping';
import { DEFAULT_SETTINGS, type Currency, type Lexicon, type Product, type Settings, type StoreStatus, type StoreUpdate, type VatMode } from '../shared/types';
import { supportedRaw } from '../stores/supported';

const params = new URLSearchParams(location.search);
const instant = params.has('szukaj');
const firstRun = params.has('puste');
const withBanner = params.has('pasek');
const update: UpdateState = withBanner
  ? { kind: params.get('pasek') === 'strona' ? 'available' : 'ready', version: '1.1.0' }
  : { kind: 'idle' };

const shipping = (cost: number, freeFrom?: number): ShippingInfo => ({
  currency: 'PLN',
  vat: 'brutto',
  methods: [{ label: 'Kurier', cost }],
  checkedAt: '2026-12-01',
  sourceUrl: 'https://example.invalid/dostawa',
  ...(freeFrom === undefined ? {} : { freeFrom }),
});

const store = (id: string, name: string, extra: Partial<StoreInfo> = {}): StoreInfo => ({
  id,
  name,
  userAdded: false,
  supported: true,
  overridesSupported: false,
  currency: 'PLN',
  ...extra,
});

/** The stores as the program itself lists them, with their real currencies and login facts. */
const programStores = (): StoreInfo[] =>
  storeInfos(createStoreRegistry({ builtIn: adapters, supported: sanitizeSupported(supportedRaw, () => true), load: () => [], save: () => {} }));

const STORES: StoreInfo[] = firstRun ? programStores() : [
  store('magboss', 'magboss.pl', { shipping: shipping(15.99, 300) }),
  store('ccsonline', 'ccsonline.biz.pl'),
  store('marcell', 'mar-cell.pl', { shipping: shipping(13.99) }),
  store('mobileparts', 'mobileparts.shop', { currency: 'EUR' }),
  store('gsmok', 'gsmok.pl', { shipping: shipping(14.99) }),
  store('telesalon', 'telesalon.pl', { shipping: shipping(12, 400) }),
  store('hurtownia-dluga', 'czesci-do-telefonow-hurt.example.com.pl', { userAdded: true, supported: false, shipping: shipping(19) }),
  store('aparts', 'a-parts.shop'),
  store('lcdpartner', 'lcdpartner.com'),
  store('nieuzywana', 'nieuzywana-hurtownia.pl'),
];

if (params.has('duzo')) for (let i = 1; i <= 14; i++) STORES.push(store(`duzo-${i}`, `hurtownia-${i}.example.pl`, { shipping: shipping(10 + i, 200) }));

const startLexicon = (): Lexicon => ({
  synonyms: [
    ['lcd', 'wyświetlacz', 'ekran', 'display', 'screen', 'oled'],
    ['bateria', 'akumulator', 'battery'],
    ['klapka', 'obudowa tylna', 'back cover', 'tylna klapka'],
  ],
  variants: ['pro', 'max', 'mini', 'plus', 'ultra', 'fe', 'lite', 'se', '5g', '4g'],
});
let lexicon = startLexicon();

let settings: Settings = {
  ...DEFAULT_SETTINGS,
  // Outside ?puste the user is past onboarding, as anyone with stores chosen in an earlier version.
  startDone: !firstRun,
  countNoticeSeen: !withBanner,
  enabledStores: firstRun ? [] : STORES.slice(0, params.has('duzo') ? STORES.length : 9).map((s) => s.id),
};

interface Offer {
  title: string;
  amount: number | null;
  vat?: VatMode;
  currency?: Currency;
  availability?: string;
  inStock?: boolean | null;
  text?: string;
  image?: true;
}

const offers = (storeId: string, list: Offer[], firstNo = 0): Product[] =>
  list.map((o, i) => ({
    storeId,
    title: o.title,
    price: { amount: o.amount, currency: o.currency ?? 'PLN', vatMode: o.vat ?? 'brutto', text: o.text ?? (o.amount === null ? '' : `${o.amount}`) },
    availabilityText: o.availability ?? '',
    inStock: o.inStock === undefined ? true : o.inStock,
    url: `https://example.invalid/${storeId}/${firstNo + i}`,
    ...(o.image ? { imageUrl: new URL('./podglad-czesc.svg', location.href).href } : {}),
  }));

const netto = (brutto: number): number => Math.round((brutto / 1.23) * 100) / 100;

const ANSWERS: { storeId: string; after: number; status: StoreStatus; products: Product[] }[] = [
  {
    storeId: 'magboss',
    after: 300,
    status: { kind: 'ok', count: 4, guest: false },
    products: offers('magboss', [
      { title: 'Wyświetlacz iPhone 13 Service Pack 661-21988 czarny', amount: netto(489), vat: 'netto', availability: '7 szt.', image: true },
      { title: 'Wyświetlacz iPhone 13 Soft OLED czarny', amount: 268, availability: '15 szt.' },
      { title: 'Wyświetlacz LCD iPhone 13 demontaż, używany, stan bardzo dobry, czarny', amount: 389, availability: '2 szt.' },
      { title: 'Szkło hartowane iPhone 13 5D czarne', amount: 9.9, availability: '120 szt.' },
    ]),
  },
  {
    storeId: 'ccsonline',
    after: 500,
    status: { kind: 'ok', count: 3, guest: false },
    products: offers('ccsonline', [
      { title: 'LCD + dotyk iPhone 13 oryginał czarny', amount: 512, image: true },
      { title: 'LCD iPhone 13 z ramką biały', amount: 455 },
      { title: 'LCD iPhone 13 oryginał z demontażu niebieski', amount: 398, inStock: false },
    ]),
  },
  {
    storeId: 'marcell',
    after: 800,
    status: { kind: 'ok', count: 3, guest: false },
    products: offers('marcell', [
      { title: 'Ekran iPhone 13 org. Apple z ramką czarny', amount: 529, availability: '3 szt.' },
      { title: 'Ekran LCD iPhone 13 Incell AQ7 biały', amount: 149, availability: '40 szt.' },
      { title: 'Ekran LCD iPhone 13 Incell ZY czarny', amount: 139, inStock: null, availability: 'Dostępność: 2-3 dni' },
      { title: 'Wyświetlacz iPhone 13 oryginalny Apple czarny, komplet z ramką, głośnikiem rozmów i zespołem czujników zbliżeniowych, fabrycznie nowy', amount: 579, inStock: false, availability: 'brak w magazynie' },
    ]),
  },
  {
    storeId: 'mobileparts',
    after: 1000,
    status: { kind: 'ok', count: 2, guest: false, sent: 'display iphone 13' },
    products: offers('mobileparts', [
      { title: 'Wyświetlacz Apple iPhone 13 genuine 661-21988', amount: 541.5, availability: 'NL: 10', image: true },
      { title: 'LCD Display iPhone 13 original refurbished black', amount: 118.4, currency: 'EUR', vat: 'nieznane', text: '€118,40', availability: 'NL: 4' },
    ]),
  },
  {
    storeId: 'gsmok',
    after: 1200,
    status: { kind: 'ok', count: 2, guest: true },
    products: offers('gsmok', [
      { title: 'Wyświetlacz iPhone 13 Incell JK czarny', amount: netto(119), vat: 'netto', availability: '24 szt.', image: true },
      { title: 'LCD iPhone 13 czarny', amount: 471, availability: '5 szt.' },
    ]),
  },
  {
    storeId: 'telesalon',
    after: 1500,
    status: { kind: 'ok', count: 2, guest: false },
    products: offers('telesalon', [
      { title: 'LCD iPhone 13 Hard OLED GX czarny', amount: 214, availability: '11 szt.' },
      { title: 'LCD iPhone 13 używany grade A czarny', amount: 412, availability: '1 szt.' },
    ]),
  },
  {
    storeId: 'hurtownia-dluga',
    after: 1700,
    status: { kind: 'ok', count: 1, guest: false },
    products: offers('hurtownia-dluga', [{ title: 'Wyświetlacz LCD iPhone 13 Incell premium czarny', amount: 176.5, availability: 'jest' }]),
  },
  { storeId: 'aparts', after: 1900, status: { kind: 'login' }, products: [] },
  // lcdpartner never answers: it stays "szuka…".
];

// ?dlugie: a long list, 40 more originals and 40 more replacements from the first store.
if (params.has('dlugie')) {
  const more = Array.from({ length: 40 }, (_, i) => [
    { title: `Wyświetlacz iPhone 13 oryginał czarny, partia ${i + 1}`, amount: 545 + i * 3, availability: `${i + 1} szt.` },
    { title: `Wyświetlacz iPhone 13 Incell czarny, partia ${i + 1}`, amount: 121 + i * 2, availability: `${i + 1} szt.` },
  ]).flat();
  ANSWERS[0]!.products.push(...offers('magboss', more, 100));
}

// ?logowanie: only three stores answer; the other six want the user to log in.
const LOGGED_IN = ['magboss', 'marcell', 'lcdpartner'];
const answers = params.has('logowanie')
  ? ANSWERS.map((a) => (LOGGED_IN.includes(a.storeId) ? a : { ...a, status: { kind: 'login' } as StoreStatus, products: [] }))
  : ANSWERS;

/** ?puste: the stores whose "Zaloguj" was clicked; from the next search on they answer as to a logged-in user. */
const loginsOpened = new Set<string>();

/** ?puste: what every store of the program answers now; one without data here finds nothing. */
const firstRunAnswers = (): typeof ANSWERS =>
  STORES.map((s, i) => {
    const sample = ANSWERS.find((a) => a.storeId === (s.id === 'u-telesalon-pl' ? 'telesalon' : s.id));
    const answer = sample && { ...sample, storeId: s.id, products: sample.products.map((p) => ({ ...p, storeId: s.id })) };
    if (!answer) return { storeId: s.id, after: 400 + i * 70, status: { kind: 'empty' }, products: [] };
    if (s.id === 'ccsonline' && !loginsOpened.has(s.id)) return { ...answer, status: { kind: 'login' }, products: [] };
    if (s.id === 'gsmok' && loginsOpened.has(s.id)) return { ...answer, status: { kind: 'ok', count: answer.products.length, guest: false } };
    return answer;
  });

const listeners: ((u: StoreUpdate) => void)[] = [];
let searchId = 0;
let savedReports = 3;

const push = (update: StoreUpdate): void => {
  if (update.searchId !== searchId) return;
  for (const cb of listeners) cb(update);
};

const done = (): Promise<void> => Promise.resolve();

const api: Api = {
  search() {
    const id = ++searchId;
    for (const s of STORES) push({ searchId: id, storeId: s.id, status: { kind: 'searching' }, products: [] });
    for (const a of firstRun ? firstRunAnswers() : answers) {
      const update: StoreUpdate = { searchId: id, storeId: a.storeId, status: a.status, products: a.products };
      if (instant) push(update);
      else setTimeout(() => push(update), a.after);
    }
    return Promise.resolve(id);
  },
  onStoreUpdate(cb) {
    listeners.push(cb);
  },
  getStores: () => Promise.resolve(STORES),
  onStoresChanged() {},
  getSettings: () => Promise.resolve(settings),
  setSettings(next) {
    settings = next;
    return Promise.resolve(settings);
  },
  getLexicon: () => Promise.resolve(lexicon),
  setLexicon(next) {
    lexicon = next;
    return Promise.resolve(lexicon);
  },
  resetLexicon() {
    lexicon = startLexicon();
    return Promise.resolve(lexicon);
  },
  openStore: done,
  loginStore(storeId) {
    loginsOpened.add(storeId);
    return Promise.resolve();
  },
  logOut: done,
  addStore: done,
  reteachStore: done,
  removeStore: done,
  getAppInfo: () => Promise.resolve({ version: '1.0.0', update }),
  onUpdateState() {},
  checkUpdates: done,
  restartToUpdate: done,
  openRelease: done,
  lastDiagnostics: () => Promise.resolve({ file: 'gsmok-20261230-210500.json', storeId: 'gsmok', time: '2026-12-30 21:05' }),
  sendReport: () => new Promise((resolve) => setTimeout(() => resolve('sent'), 800)),
  countDiagnostics: () => Promise.resolve(savedReports),
  clearDiagnostics() {
    const removed = savedReports;
    savedReports = 0;
    return Promise.resolve(removed);
  },
};

window.api = api;

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const click = (selector: string): void => document.querySelector<HTMLElement>(selector)?.click();

async function start(): Promise<void> {
  await import('./app');
  await settle();
  if (!instant) return;
  const query = document.getElementById('query') as HTMLInputElement;
  query.value = 'lcd iphone 13';
  (document.getElementById('search-form') as HTMLFormElement).requestSubmit();
  await settle();
  if (params.has('zwin')) {
    click('.sec[data-quality="zamiennik"] .sec-head');
    click('.sec[data-quality="uzywany"] .sec-head');
  }
  if (params.has('kolor')) click('#filters button[data-color="czarny"]');
  if (params.has('ustawienia')) click('#settings-link');
  const focus = params.get('fokus');
  if (focus) document.querySelector<HTMLElement>(focus)?.focus();
}

void start();
