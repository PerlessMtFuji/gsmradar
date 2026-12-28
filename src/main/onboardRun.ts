// Developer mode `--onboard`: visits a wholesaler's site as an anonymous guest, in a throw-away in-memory session,
// and hands the loaded pages to the pure onboarding core (src/core/onboard.ts). Writes a supported-store recipe,
// its test fixtures and a section of onboarding/report.md. Never logs in, never submits a form: it only loads the
// home page, search addresses and the delivery page, one store after another, at a human pace.
import { app } from 'electron';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHALLENGE_SELECTORS } from '../core/adapter';
import {
  buildOnboardResult,
  deliveryLinkOf,
  detectPlatform,
  fallbackQueries,
  fixtureCards,
  hintsFromFile,
  ONBOARD_QUERIES,
  type OnboardHint,
  type OnboardPage,
  type OnboardResult,
  type Platform,
  proposeShipping,
  searchTemplateFor,
  searchTemplateFromForm,
  trimResultsPage,
  usableSearchTemplate,
} from '../core/onboard';
import { readCards } from '../core/recipeAdapter';
import { sanitizeSupported } from '../core/recipeStore';
import { NONSENSE_QUERY, priceRate } from '../core/teachChecks';
import { hostName } from '../core/teachDraft';
import type { StoreRecipe } from '../shared/recipe';
import { sanitizeShipping, type ShippingInfo } from '../shared/shipping';
import { createElectronDriver, parseHtml } from './electronDriver';
import { RefusedError } from './navGuard';
import { isSelector } from './settings';

const PAGE_LIMIT_MS = 20000;
const SETTLE_MS = 2000;
const PAUSE_MS = 2000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const root = (): string => app.getAppPath();
const today = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

interface Loaded { html: string; url: string; doc: Document }

/**
 * One hidden window in the in-memory session `onboard-<host>`; with `dump` (not in --check, which writes
 * nothing but its report) each page is saved in onboarding/pages/<host>/.
 */
function createVisitor(host: string, o: { dump: boolean }) {
  const partition = `onboard-${host}`;
  const driver = createElectronDriver({ id: partition, name: host, homeUrl: `https://${host}/` }, { partition });
  const dumpDir = join(root(), 'onboarding', 'pages', host);
  if (o.dump) mkdirSync(dumpDir, { recursive: true });
  let loads = 0;
  return {
    get loads() {
      return loads;
    },
    async load(url: string, name: string): Promise<Loaded> {
      if (loads > 0) await sleep(PAUSE_MS);
      loads += 1;
      const deadline = Date.now() + PAGE_LIMIT_MS;
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<void>((resolve) => (timer = setTimeout(resolve, PAGE_LIMIT_MS)));
      try {
        await Promise.race([driver.start({ kind: 'url', url }), timeout]);
      } finally {
        clearTimeout(timer);
      }
      while (Date.now() < deadline && !(await driver.loaded())) await sleep(250);
      // Past the page's time limit: stop the load, so nothing of it carries over into the next page's.
      if (!(await driver.loaded()) && !driver.window.isDestroyed()) driver.window.webContents.stop();
      await sleep(SETTLE_MS);
      const movedTo = driver.refusedHost?.() ?? null;
      if (movedTo !== null) throw new RefusedError(movedTo);
      const snap = await driver.snapshot();
      if (o.dump) writeFileSync(join(dumpDir, `${name}.html`), snap.html, 'utf8');
      console.log(`onboard: ${host}: ${name} <- ${snap.url}`);
      return { ...snap, doc: parseHtml(snap.html, snap.url) };
    },
    dispose: () => driver.dispose(),
  };
}

const searchUrl = (template: string, query: string): string => template.replace('{query}', () => encodeURIComponent(query));
const hasChallenge = (doc: Document): boolean => CHALLENGE_SELECTORS.some((sel) => doc.querySelector(sel) !== null);

function sameStoreHost(host: string, url: string): boolean {
  try {
    return hostName(url) === host;
  } catch {
    return false;
  }
}

/** The page without scripts, styles and comments (the fixture of the "nothing found" page). */
function withoutScripts(doc: Document): string {
  const copy = doc.cloneNode(true) as Document;
  for (const el of Array.from(copy.querySelectorAll('script, style'))) el.remove();
  const walker = copy.createTreeWalker(copy, 128 /* NodeFilter.SHOW_COMMENT */);
  const comments: Node[] = [];
  for (let c = walker.nextNode(); c; c = walker.nextNode()) comments.push(c);
  for (const c of comments) c.parentNode?.removeChild(c);
  return `<!DOCTYPE html>\n${copy.documentElement.outerHTML}`;
}

/** The shipping proposal of the home and delivery pages, and whether `sanitizeShipping` accepts it. */
function shippingOf(pages: Loaded[], homeUrl: string): { raw: Partial<ShippingInfo>; accepted: ShippingInfo | null } {
  const raw = proposeShipping(pages.map((p) => ({ doc: p.doc, url: p.url })), today());
  return { raw, accepted: sanitizeShipping(raw, homeUrl) };
}

// ---------------------------------------------------------------------------------------------------------------
// Report

const reportFile = (): string => join(root(), 'onboarding', 'report.md');

/** Replaces the section titled `title` in onboarding/report.md, or appends it. */
function writeSection(title: string, lines: string[]): void {
  const file = reportFile();
  mkdirSync(join(root(), 'onboarding'), { recursive: true });
  const old = existsSync(file) ? readFileSync(file, 'utf8') : '# Onboarding: raport\n\n';
  const parts = old.split(/^(?=## )/m);
  const section = `## ${title}\n\n${lines.join('\n')}\n\n`;
  const at = parts.findIndex((p) => p.startsWith(`## ${title}\n`));
  if (at === -1) parts.push(section);
  else parts[at] = section;
  writeFileSync(file, parts.join('').replace(/\n*$/, '\n'), 'utf8');
}

function shippingLines(s: { raw: Partial<ShippingInfo>; accepted: ShippingInfo | null } | null): string[] {
  if (!s) return ['- Wysyłka: nie sprawdzono'];
  if (s.accepted) return [`- Wysyłka: ${JSON.stringify(s.accepted)}`, `- Źródło wysyłki (sourceUrl): ${s.accepted.sourceUrl}`];
  if (Object.keys(s.raw).length === 0) return ['- Wysyłka: brak propozycji (nic nie znaleziono na stronach)'];
  return [`- Wysyłka: propozycja odrzucona przez sanitizeShipping: ${JSON.stringify(s.raw)}`];
}

interface StoreOutcome {
  host: string;
  hint: OnboardHint | undefined;
  platform?: Platform;
  template?: string | null;
  deliveryUrl?: string | null;
  result?: OnboardResult;
  shipping?: { raw: Partial<ShippingInfo>; accepted: ShippingInfo | null } | null;
  problems: string[];
  written: string;
  loads: number;
}

function reportStore(o: StoreOutcome): void {
  const r = o.result;
  const lines = [
    `- Data: ${today()}`,
    `- Platforma: ${o.platform ?? 'nie ustalono'}`,
    `- Wzór wyszukiwania: ${o.template ?? 'brak'}`,
    `- Problemy: ${o.problems.length > 0 ? o.problems.join(', ') : 'brak'}`,
  ];
  const h = o.hint;
  if (h?.search) lines.push(`- Podpowiedź (onboarding/hints.json): wzór wyszukiwania z podpowiedzi${o.problems.includes('no-search') ? ' — odrzucony (nie https, inny host albo nie jedno {query})' : ''}; uwaga: ${h.note}`);
  if (h?.vat) {
    const how = r?.vatFromHint ? 'użyty (ceny bez etykiety)' : r?.problems.includes('vat-hint-conflict') ? 'sprzeczny z etykietą ceny' : r ? 'nieużyty (etykieta przy cenie ma pierwszeństwo)' : 'nie sprawdzono';
    lines.push(`- Podpowiedź (onboarding/hints.json): VAT ${h.vat} — ${how}; uwaga: ${h.note}`);
  }
  if (r) {
    lines.push('- Karty na frazę:');
    for (const [q, n] of Object.entries(r.cardsPerQuery)) lines.push(`  - „${q}”: ${n}`);
    lines.push(
      r.fallbacks.length > 0
        ? `- Fraza zapasowa: ${r.fallbacks.map((f) => `„${f.query}” zamiast „${f.replaced}”`).join('; ')}`
        : '- Fraza zapasowa: nie',
    );
    lines.push(`- Język fraz (queryLang): ${r.queryLang ?? 'brak'}`);
    lines.push(r.outOfStock ? `- Niedostępne oznaczone plakietką: ${r.outOfStock.marked} z ${r.outOfStock.total}` : '- brak plakietki niedostępności');
    lines.push('- Pierwsze produkty (tytuł | cena | dostępność):');
    for (const p of r.sample) lines.push(`  - ${p.title} | ${p.price} | ${p.availability || '—'}`);
    if (r.sample.length === 0) lines.push('  - (brak)');
  }
  lines.push(`- Strona dostawy: ${o.deliveryUrl === undefined ? 'nie sprawdzono' : (o.deliveryUrl ?? 'nie znaleziono odnośnika')}`);
  lines.push(...shippingLines(o.shipping ?? null));
  lines.push(`- Zapisano: ${o.written}`);
  lines.push(`- Załadowane strony: ${o.loads}`);
  writeSection(o.host, lines);
}

// ---------------------------------------------------------------------------------------------------------------
// Onboarding one store

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/** Writes the recipe and its fixtures; returns what was written, or why nothing was. */
function writeStore(host: string, recipe: StoreRecipe, resultPage: OnboardPage, emptyDoc: Document): string {
  const [sane] = sanitizeSupported([recipe], isSelector);
  if (!sane) return 'nie — przepis nie przeszedł sanitizeSupported';
  const trimmed = trimResultsPage(resultPage.doc, sane.card, fixtureCards(resultPage.doc, resultPage.url, sane, 5));
  const products = readCards(parseHtml(trimmed, sane.homeUrl), sane.homeUrl, sane).products;
  if (products.length === 0) return 'nie — przepis nie czyta żadnego produktu z okrojonej strony wyników';
  const fixtures = join(root(), 'tests', 'fixtures', 'supported', host);
  mkdirSync(fixtures, { recursive: true });
  mkdirSync(join(root(), 'src', 'stores', 'supported'), { recursive: true });
  writeJson(join(root(), 'src', 'stores', 'supported', `${host}.json`), sane);
  writeFileSync(join(fixtures, 'results.html'), trimmed, 'utf8');
  writeFileSync(join(fixtures, 'empty.html'), withoutScripts(emptyDoc), 'utf8');
  writeJson(join(fixtures, 'expected.json'), {
    products: products.map((p) => ({ title: p.title, amount: p.price.amount, inStock: p.inStock })),
  });
  return `tak — src/stores/supported/${host}.json, tests/fixtures/supported/${host}/ (results.html z „${resultPage.query}”, ${products.length} kart)`;
}

async function onboardStore(arg: string, hints: Record<string, OnboardHint>): Promise<boolean> {
  const host = hostName(`https://${arg.replace(/^https?:\/\//i, '')}`);
  const hint = hints[host];
  const out: StoreOutcome = { host, hint, problems: [], written: 'nie', loads: 0 };
  const visitor = createVisitor(host, { dump: true });
  try {
    const home = await visitor.load(`https://${arg.replace(/^https?:\/\//i, '').replace(/\/+$/, '')}/`, 'home');
    if (!sameStoreHost(host, home.url)) {
      out.problems.push('other-host');
      return false;
    }
    if (hasChallenge(home.doc)) {
      out.problems.push('challenge');
      return false;
    }
    const homeUrl = `${new URL(home.url).origin}/`;
    out.platform = detectPlatform(home.html);
    // The page's own search form first: it names the store's real address (mobilepart.pl's PrestaShop searches
    // under /pl/szukaj; the platform's /szukaj redirects there and loses the query). The platform's known path
    // serves stores whose search box is not a GET form (ShopGold's posts). Only a form that looks like a search
    // counts, so a newsletter form never becomes the search address.
    // A hint's address replaces the detected one, and is checked the same way before anything is loaded.
    out.template = hint?.search ?? searchTemplateFromForm(home.doc, home.url) ?? searchTemplateFor(out.platform, homeUrl);
    if (!out.template || !usableSearchTemplate(homeUrl, out.template)) {
      out.problems.push('no-search');
      return false;
    }

    const pages: OnboardPage[] = [];
    for (const [i, q] of ONBOARD_QUERIES.entries()) {
      const page = await visitor.load(searchUrl(out.template, q.query), `query-${i + 1}-${q.lang}`);
      pages.push({ query: q.query, lang: q.lang, doc: page.doc, url: page.url });
    }
    // The core decides which fallback phrases the pages read so far call for (at most one per language).
    for (const q of fallbackQueries({ homeUrl, pages, ...(hint?.vat ? { hint: { vat: hint.vat } } : {}) })) {
      const page = await visitor.load(searchUrl(out.template, q.query), `query-fallback-${q.lang}`);
      pages.push({ query: q.query, lang: q.lang, doc: page.doc, url: page.url, fallback: true });
    }
    const empty = await visitor.load(searchUrl(out.template, NONSENSE_QUERY), 'empty');

    out.deliveryUrl = deliveryLinkOf(home.doc, homeUrl);
    const shippingPages = [home];
    if (out.deliveryUrl) shippingPages.push(await visitor.load(out.deliveryUrl, 'delivery'));
    out.shipping = shippingOf(shippingPages, homeUrl);

    const result = buildOnboardResult({
      homeUrl, name: host, searchTemplate: out.template, pages, emptyPage: { doc: empty.doc, url: empty.url }, today: today(),
      ...(hint?.vat ? { hint: { vat: hint.vat } } : {}),
    });
    out.result = result;
    out.problems.push(...result.problems);
    if (!result.recipe) {
      out.written = 'nie — brak przepisu (patrz problemy)';
      return false;
    }
    const recipe: StoreRecipe = { ...result.recipe, ...(out.shipping.accepted ? { shipping: out.shipping.accepted } : {}) };
    // The fixture is the first page the recipe reads at least three cards from (the page it was made on).
    const resultPage = pages.find((p) => readCards(p.doc, p.url, recipe).products.length >= 3);
    if (!resultPage) {
      out.written = 'nie — przepis nie czyta 3 kart z żadnej strony wyników';
      return false;
    }
    out.written = writeStore(host, recipe, resultPage, empty.doc);
    return out.written.startsWith('tak');
  } catch (e) {
    out.problems.push(`błąd: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  } finally {
    out.loads = visitor.loads;
    visitor.dispose();
    reportStore(out);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// --check

const sameShipping = (a: ShippingInfo | null | undefined, b: ShippingInfo | null | undefined): boolean => {
  const key = (s: ShippingInfo | null | undefined) => (s ? JSON.stringify({ ...s, checkedAt: '' }) : 'null');
  return key(a) === key(b);
};

async function checkStore(file: string): Promise<boolean> {
  const host = file.replace(/\.json$/, '');
  const lines: string[] = [`- Data: ${today()}`];
  const diffs: string[] = [];
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(root(), 'src', 'stores', 'supported', file), 'utf8'));
  } catch {
    raw = undefined;
  }
  const [recipe] = sanitizeSupported([raw], isSelector);
  if (!recipe || recipe.search.kind !== 'url') {
    writeSection(`${host} (--check)`, [...lines, '- Różnice: plik nie przechodzi sanitizeSupported albo nie ma wyszukiwania adresem']);
    return false;
  }
  const lang = recipe.queryLang === 'en' ? 'en' : 'pl';
  const visitor = createVisitor(host, { dump: false });
  try {
    const runs = [];
    for (const [i, q] of ONBOARD_QUERIES.filter((q) => q.lang === lang).slice(0, 2).entries()) {
      const page = await visitor.load(searchUrl(recipe.search.template, q.query), `check-${i + 1}-${q.lang}`);
      const run = readCards(page.doc, page.url, recipe);
      runs.push(run);
      lines.push(`- „${q.query}”: ${run.products.length} kart, priceRate ${priceRate(run).toFixed(2)}`);
      if (run.products.length < 3) diffs.push(`„${q.query}”: ${run.products.length} kart (< 3)`);
    }
    const rate = Math.min(...runs.map(priceRate));
    if (recipe.priceRate - rate > 0.2) diffs.push(`priceRate ${rate.toFixed(2)} wobec zapisanego ${recipe.priceRate.toFixed(2)}`);
    const home = await visitor.load(recipe.homeUrl, 'check-home');
    const deliveryUrl = deliveryLinkOf(home.doc, recipe.homeUrl);
    const shippingPages = [home];
    if (deliveryUrl) shippingPages.push(await visitor.load(deliveryUrl, 'check-delivery'));
    const shipping = shippingOf(shippingPages, recipe.homeUrl);
    if (!sameShipping(shipping.accepted, recipe.shipping)) {
      diffs.push(`wysyłka: teraz ${JSON.stringify(shipping.accepted ?? shipping.raw)}, zapisana ${JSON.stringify(recipe.shipping ?? null)}`);
    }
  } catch (e) {
    diffs.push(`błąd: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    visitor.dispose();
  }
  lines.push(diffs.length > 0 ? '- Różnice:' : '- Różnice: brak');
  for (const d of diffs) lines.push(`  - ${d}`);
  writeSection(`${host} (--check)`, lines);
  return diffs.length === 0;
}

// ---------------------------------------------------------------------------------------------------------------

/**
 * onboarding/hints.json, by host; {} without the file. null (the run stops) when the core rejects the file or
 * any entry in it (`hintsFromFile`): a hint silently lost would let the automaton guess.
 */
function readHints(): Record<string, OnboardHint> | null {
  const file = join(root(), 'onboarding', 'hints.json');
  const read = hintsFromFile(existsSync(file) ? readFileSync(file, 'utf8') : null);
  if ('stop' in read) {
    console.error(`onboard: ${read.stop}`);
    return null;
  }
  return read.hints;
}

/** `args`: store hosts without the scheme, or `--check`. Exit code: 0 when every store gave a recipe (no differences). */
export async function runOnboard(args: string[]): Promise<number> {
  // Each store's hidden window closes before the next one opens: that must not end the program.
  app.on('window-all-closed', () => undefined);
  if (args[0] === '--check') {
    const dir = join(root(), 'src', 'stores', 'supported');
    let ok = true;
    for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) ok = (await checkStore(file)) && ok;
    return ok ? 0 : 1;
  }
  const hosts = args.filter((a) => a.trim() !== '' && !a.startsWith('--'));
  if (hosts.length === 0) {
    console.error('użycie: --onboard <adres-bez-https>… | --onboard --check');
    return 2;
  }
  const hints = readHints();
  if (!hints) return 2;
  let ok = true;
  for (const host of hosts) ok = (await onboardStore(host, hints)) && ok;
  console.log(`onboard: raport w ${reportFile()}`);
  return ok ? 0 : 1;
}
