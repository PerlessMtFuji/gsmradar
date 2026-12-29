// Developer mode `--security-check <scenario> <profile> [start]`: runs one scenario of securityScenarios.ts or
// securityWizard.ts on the real program code in a throw-away profile. The stores are faked inside the program, so nothing
// ever reaches the network, and only the user's answers to questions are faked besides. scripts/electron-check.mjs runs
// them all.
import { app, BrowserWindow, dialog, shell } from 'electron';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import type { StoreAdapter } from '../core/adapter';
import { RENDERER, serveAppPages } from './appPages';
import { setStoreWindowOptions } from './storeWindows';

/** Tells the script to start the scenario once more on the same profile. */
const EXIT_AGAIN = 75;
/** A file in the profile that says the same for a program that did not live to give a code. */
const CRASHED = 'proba-przerwana';
const OFF_SCREEN = { x: -20_000, y: -20_000, focusable: false };

export interface FakeRequest {
  method: string;
  url: string;
  host: string;
  body: string;
  /** The folder of the session that sent it; '' for one kept in memory. */
  session: string;
}
export interface Question {
  message: string;
  buttons: string[];
  /** The answer to Enter and to Esc. */
  byDefault: string;
  onEsc: string;
}
type Page = string | Response;

export interface CheckTools {
  /** Which start on this profile this is, from 1. */
  start: number;
  /** The program's userData folder. */
  profile: string;
  /** Everything the program and the pages wrote to their consoles. */
  console: string[];
  /** Every http and https request of every session, in order. */
  requests: FakeRequest[];
  requestsTo(host: string): FakeRequest[];
  /** Answers for one host (with its port, if any); a string is an HTML page. A host without an answer gives a 404. */
  site(host: string, answer: (url: URL, request: FakeRequest) => Page | Promise<Page>): void;
  store(over?: Partial<StoreAdapter>): StoreAdapter;
  /** What the user was asked so far. */
  questions: Question[];
  /** What the user answers: a button's label. Without it a question gets the answer to Esc. */
  onQuestion(answer: (q: Question) => string | Promise<string>): void;
  /** Addresses the program gave to the user's browser. */
  inBrowser: string[];
  /** Files the program showed in their folder. */
  shownFiles: string[];
  /** A hidden window about to be shown stays out of the user's way, but counts as visible. */
  offScreen(win: BrowserWindow): void;
  /** Waits until `done` holds, also when one of its answers never comes; fails naming `what` when it does not. */
  until(what: string, done: () => unknown, timeoutMs?: number): Promise<void>;
  equal(what: string, actual: unknown, expected: unknown): void;
  /** Ends this start once the scenario returns and runs it again on the same profile. */
  startAgain(): void;
  /** Ends the program on the spot, as a crash does, and runs the scenario again on the same profile. */
  crash(): void;
}

interface ScenarioOptions {
  /** Its first start does not encrypt cookies, as version 1.0.1 did not. */
  from101?: boolean;
}
const scenarios = new Map<string, { run: (t: CheckTools) => Promise<void>; from101: boolean }>();

export function scenario(name: string, run: (t: CheckTools) => Promise<void>, { from101 = false }: ScenarioOptions = {}): void {
  scenarios.set(name, { run, from101 });
}

export const page = (body: string, title = 'Strona'): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${body}`;
export const redirect = (location: string): Response => new Response(null, { status: 302, headers: { location } });
export const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

let lastStep = '';
/** Tells the script where the scenario stands, for one that is cut off by the limit. */
function step(what: string): void {
  if (what === lastStep) return;
  lastStep = what;
  process.stdout.write(`krok: ${what}\n`);
}

const ANSWER_LIMIT_MS = 10_000;
/** `answer` of a page, or an error naming `what`: a page that goes away before it answers never does, and Electron does not say so. */
export function answered<T>(what: string, answer: Promise<T>): Promise<T> {
  step(what);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`strona nie odpowiedziała: ${what}`)), ANSWER_LIMIT_MS);
  });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}

const POLL_LIMIT_MS = 1000;
/** See CheckTools. `done` may be asked again before it has answered, so asking must change nothing. */
export async function until(what: string, done: () => unknown, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let holds = false;
  while (true) {
    step(what);
    const asked = Promise.resolve(done()).then((yes) => {
      if (yes) holds = true;
    });
    await Promise.race([asked, sleep(POLL_LIMIT_MS)]);
    if (holds) return;
    if (Date.now() > deadline) throw new Error(`nie doczekano się: ${what}`);
    await sleep(25);
  }
}

const log: string[] = [];
const requests: FakeRequest[] = [];
const sites = new Map<string, (url: URL, request: FakeRequest) => Page | Promise<Page>>();
let dir = '';

async function answerRequest(session: string, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const seen: FakeRequest = { method: request.method, url: request.url, host: url.host, body: request.body ? await request.text() : '', session };
  requests.push(seen);
  const answer = (await sites.get(url.host)?.(url, seen)) ?? new Response('404', { status: 404 });
  return typeof answer === 'string' ? new Response(answer, { headers: { 'content-type': 'text/html; charset=utf-8' } }) : answer;
}

/** Call before the app is ready. False when `args` name no folder made for a check. */
export function prepareSecurityCheck(args: string[]): boolean {
  const profile = args[1] ?? '';
  // Only a folder below the system's temporary one: a real profile can never be opened here.
  const below = relative(realpathSync.native(tmpdir()), resolve(profile));
  if (!isAbsolute(profile) || below === '' || below.startsWith('..') || isAbsolute(below)) return false;
  mkdirSync(profile, { recursive: true });
  dir = profile;
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  // The program keeps its diagnostics there; the user's own ones are never read or written here.
  const documents = join(profile, 'Dokumenty');
  mkdirSync(documents, { recursive: true });
  app.setPath('documents', documents);
  // Whatever the faked stores do not catch finds no host.
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
  // Chromium drops input until a page has been painted, and an off-screen window may wait for that for long.
  app.commandLine.appendSwitch('allow-pre-commit-input');
  app.on('session-created', (ses) => {
    const answer = answerRequest.bind(null, basename(ses.storagePath ?? ''));
    ses.protocol.handle('https', answer);
    ses.protocol.handle('http', answer);
  });
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (e) => log.push(e.message));
  });
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    const write = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      log.push(args.map(String).join(' '));
      write(...args);
    };
  }
  // A scenario closes its windows as it goes.
  app.on('window-all-closed', () => undefined);
  setStoreWindowOptions(OFF_SCREEN);
  return true;
}

function createTools(start: number, again: () => void): CheckTools {
  const questions: Question[] = [];
  const inBrowser: string[] = [];
  const shownFiles: string[] = [];
  let answer: ((q: Question) => string | Promise<string>) | null = null;

  const showMessageBox = async (...args: unknown[]): Promise<Electron.MessageBoxReturnValue> => {
    const o = args.at(-1) as Electron.MessageBoxOptions;
    const buttons = o.buttons ?? [];
    const label = (at: number | undefined): string => (at === undefined ? '' : (buttons[at] ?? ''));
    const question = { message: [o.message, o.detail].filter(Boolean).join(' '), buttons, byDefault: label(o.defaultId), onEsc: label(o.cancelId) };
    questions.push(question);
    const chosen = buttons.indexOf(answer ? await answer(question) : question.onEsc);
    if (chosen === -1) throw new Error('nie ma takiej odpowiedzi');
    return { response: chosen, checkboxChecked: false };
  };
  dialog.showMessageBox = showMessageBox as typeof dialog.showMessageBox;
  shell.openExternal = async (url) => void inBrowser.push(url);
  shell.showItemInFolder = (path) => void shownFiles.push(path);

  return {
    start,
    profile: dir,
    console: log,
    requests,
    requestsTo: (host) => requests.filter((r) => r.host === host),
    site: (host, answerSite) => void sites.set(host, answerSite),
    store: (over) => ({
      id: 'sklep',
      name: 'Sklep',
      homeUrl: 'https://sklep.test/',
      loginUrl: 'https://sklep.test/logowanie',
      defaultCurrency: 'PLN',
      defaultVatMode: 'brutto',
      requiresLogin: false,
      loginCheck: 'none',
      selectors: { results: '.produkt', loggedIn: ':not(*)' },
      startSearch: (query) => ({ kind: 'url', url: `https://sklep.test/szukaj?q=${encodeURIComponent(query)}` }),
      extract: () => [],
      ...over,
    }),
    questions,
    onQuestion: (next) => void (answer = next),
    inBrowser,
    shownFiles,
    offScreen(win) {
      win.setPosition(OFF_SCREEN.x, OFF_SCREEN.y);
      win.setFocusable(OFF_SCREEN.focusable);
    },
    until,
    equal(what, actual, expected) {
      const [is, should] = [JSON.stringify(actual), JSON.stringify(expected)];
      if (is !== should) throw new Error(`${what}: jest ${is}, ma być ${should}`);
    },
    startAgain: again,
    crash() {
      writeFileSync(join(dir, CRASHED), '');
      process.kill(process.pid, 'SIGKILL');
    },
  };
}

/** `--list` prints the names of the scenarios, one a line, with a mark at those that begin as version 1.0.1. Returns the exit code. */
export async function runSecurityCheck([name = '', , start = '1']: string[]): Promise<number> {
  if (name === '--list') {
    // Before the app is ready: ending right after that now and then crashes Electron.
    console.log([...scenarios].map(([known, { from101 }]) => (from101 ? `${known} od-1.0.1` : known)).join('\n'));
    return 0;
  }
  const run = scenarios.get(name)?.run;
  if (!run) {
    console.error(`nie ma scenariusza „${name}”`);
    return 1;
  }
  step(`start ${start}`);
  await app.whenReady();
  serveAppPages(RENDERER);
  let again = false;
  const tools = createTools(Number(start), () => (again = true));
  try {
    await run(tools);
    step('koniec');
    return again ? EXIT_AGAIN : 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    for (const r of requests) console.error(`  żądanie: ${r.method} ${r.url}`);
    for (const q of tools.questions) console.error(`  pytanie: ${q.message}`);
    for (const w of BrowserWindow.getAllWindows()) console.error(`  okno: „${w.getTitle()}” ${w.webContents.getURL()}`);
    return 1;
  }
}
