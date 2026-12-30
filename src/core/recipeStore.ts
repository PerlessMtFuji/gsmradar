import { type FieldRead, type ImageRead, MAX_RECIPE_TEXT, type RecipeFields, type RecipeLogin, type RecipeSearch, type StoreRecipe } from '../shared/recipe';
import { type QueryLang, sanitizeShipping } from '../shared/shipping';
import type { Currency, PageLang, VatMode } from '../shared/types';
import type { StoreAdapter } from './adapter';
import { adapterFromRecipe } from './recipeAdapter';
import { cleanPageUrl, cleanTemplate, siteRoot } from './storeUrl';

const MAX_TEXT = MAX_RECIPE_TEXT;
const MAX_NAME = 80;
const CURRENCIES: readonly string[] = ['PLN', 'EUR', 'USD', 'GBP'] satisfies Currency[];
const VAT_MODES: readonly string[] = ['netto', 'brutto', 'nieznane'] satisfies VatMode[];

const bareHost = (host: string): string => host.replace(/^www\./, '');

/** Id of a store taught by the user: `u-` + host without `www`, dots turned into hyphens. */
export function recipeIdForHost(homeUrl: string): string {
  return `u-${bareHost(new URL(homeUrl).hostname).replace(/\./g, '-')}`;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max = MAX_TEXT): v is string => typeof v === 'string' && v.length <= max;

class Skip extends Error {}
const need = (ok: boolean): void => {
  if (!ok) throw new Skip();
};

function sanitizeRecipe(raw: unknown, isSelector: (s: string) => boolean): StoreRecipe {
  need(isObj(raw));
  const r = raw as Obj;
  /** A selector that is not empty and usable. */
  const sel = (v: unknown): string => {
    need(text(v) && v !== '' && isSelector(v));
    return v as string;
  };
  /** Like `sel`, but `''` (the card itself) is fine. */
  const fieldSel = (v: unknown): string => {
    if (v === '') return '';
    return sel(v);
  };
  const field = (v: unknown): FieldRead => {
    need(isObj(v));
    const f = v as Obj;
    const selector = fieldSel(f.selector);
    if (f.attr === undefined) return { selector };
    need(text(f.attr) && f.attr !== '');
    return { selector, attr: f.attr as string };
  };

  need(r.version === 1);
  need(text(r.homeUrl) && /^https:/i.test(r.homeUrl));
  const root = siteRoot(r.homeUrl as string);
  if (root === null) throw new Skip();
  const homeUrl = cleanPageUrl(root, r.homeUrl as string);
  const id = recipeIdForHost(homeUrl);
  need(r.id === id);
  need(text(r.name, MAX_NAME) && r.name !== '');
  need(typeof r.loginUrl === 'string');
  const loginUrl = cleanPageUrl(homeUrl, r.loginUrl as string);
  need(text(r.taughtAt));
  need(typeof r.currency === 'string' && CURRENCIES.includes(r.currency));
  need(typeof r.vatMode === 'string' && VAT_MODES.includes(r.vatMode));
  need(typeof r.priceRate === 'number' && r.priceRate >= 0 && r.priceRate <= 1);

  need(isObj(r.search));
  const s = r.search as Obj;
  let search: RecipeSearch;
  if (s.kind === 'url') {
    need(typeof s.template === 'string');
    const template = cleanTemplate(homeUrl, s.template as string);
    search = template === null ? { kind: 'relearn' } : { kind: 'url', template };
  } else if (s.kind === 'relearn') {
    search = { kind: 'relearn' };
  } else {
    need(s.kind === 'form' && typeof s.url === 'string');
    const url = cleanPageUrl(homeUrl, s.url as string);
    const inputSelector = sel(s.inputSelector);
    search =
      s.submitSelector === undefined
        ? { kind: 'form', url, inputSelector }
        : { kind: 'form', url, inputSelector, submitSelector: sel(s.submitSelector) };
  }

  const card = sel(r.card);

  const readFields = (raw: unknown): Omit<RecipeFields, 'url'> => {
    need(isObj(raw));
    const f = raw as Obj;
    const out: Omit<RecipeFields, 'url'> = { title: field(f.title), price: field(f.price) };
    if (f.availability !== undefined) {
      out.availability = field(f.availability);
      const whenAbsent = (f.availability as Obj).whenAbsent;
      if (whenAbsent !== undefined) {
        need(whenAbsent === 'in-stock');
        out.availability.whenAbsent = 'in-stock';
      }
      const count = (f.availability as Obj).count;
      if (count !== undefined) {
        out.availability.count = field(count);
        const lastUpTo = (count as Obj).lastUpTo;
        if (lastUpTo !== undefined) {
          need(Number.isInteger(lastUpTo) && (lastUpTo as number) > 0);
          out.availability.count.lastUpTo = lastUpTo as number;
        }
      }
    }
    if (f.sku !== undefined) out.sku = field(f.sku);
    if (f.image !== undefined) {
      need(isObj(f.image));
      const i = f.image as Obj;
      need(i.from === 'img' || i.from === 'background');
      const image: ImageRead = { selector: fieldSel(i.selector), from: i.from as 'img' | 'background' };
      out.image = image;
    }
    return out;
  };
  const fields: RecipeFields = { ...readFields(r.fields), url: field((r.fields as Obj).url) };

  let productPage: StoreRecipe['productPage'];
  if (r.productPage !== undefined) {
    need(isObj(r.productPage));
    const p = r.productPage as Obj;
    productPage = { card: sel(p.card), fields: readFields(p.fields) };
  }

  need(isObj(r.empty));
  const e = r.empty as Obj;
  const empty: StoreRecipe['empty'] = e.unsure === true ? { unsure: true } : { selector: sel(e.selector) };

  need(isObj(r.login));
  const l = r.login as Obj;
  let login: RecipeLogin;
  if (l.mode === 'none' || l.mode === 'unknown') login = { mode: l.mode };
  else {
    need(l.mode === 'detected' && typeof l.requiresLogin === 'boolean');
    login = { mode: 'detected', selector: sel(l.selector), requiresLogin: l.requiresLogin as boolean };
  }

  // Optional extras: a bad one is left out, it never costs the store.
  const shipping = sanitizeShipping(r.shipping, homeUrl);
  const queryLang = r.queryLang === 'pl' || r.queryLang === 'en' || r.queryLang === 'both' ? (r.queryLang as QueryLang) : undefined;
  const pageLang = r.pageLang === 'pl' || r.pageLang === 'en' ? (r.pageLang as PageLang) : undefined;

  return {
    version: 1,
    id,
    name: r.name as string,
    homeUrl,
    loginUrl,
    taughtAt: r.taughtAt as string,
    currency: r.currency as Currency,
    vatMode: r.vatMode as VatMode,
    search,
    card,
    fields,
    empty,
    login,
    ...(productPage ? { productPage } : {}),
    priceRate: r.priceRate as number,
    ...(shipping ? { shipping } : {}),
    ...(queryLang ? { queryLang } : {}),
    ...(pageLang ? { pageLang } : {}),
  };
}

/**
 * The valid entries of what stores.json held, with safe addresses only; everything else is skipped. A store whose
 * search address cannot be kept safely stays, to be taught again (`relearn`). `isSelector` says whether a selector
 * can be used at all.
 */
export function sanitizeRecipes(raw: unknown, isSelector: (s: string) => boolean): StoreRecipe[] {
  if (!Array.isArray(raw)) return [];
  const out: StoreRecipe[] = [];
  for (const entry of raw) {
    try {
      const r = sanitizeRecipe(entry, isSelector);
      if (!out.some((o) => o.id === r.id)) out.push(r);
    } catch (e) {
      if (!(e instanceof Skip)) throw e;
    }
  }
  return out;
}

/** Like `sanitizeRecipes`, for the recipes shipped with the program: they also need a search that runs, a known VAT mode and no login. */
export function sanitizeSupported(raw: unknown[], isSelector: (s: string) => boolean): StoreRecipe[] {
  return sanitizeRecipes(raw, isSelector).filter((r) => r.search.kind !== 'relearn' && r.vatMode !== 'nieznane' && r.login.mode === 'none');
}

/** Where a store comes from; `user-over-supported` is a supported store the user taught again. */
export type StoreSource = 'built-in' | 'supported' | 'user' | 'user-over-supported';

export interface StoreRegistry {
  /** Built-in stores, then the supported ones the user has not replaced, then the user's own. */
  all(): StoreAdapter[];
  find(id: string): StoreAdapter | undefined;
  /** The user's recipe, or else the supported one. */
  recipe(id: string): StoreRecipe | undefined;
  source(id: string): StoreSource | undefined;
  /** Whether a store with this address (ignoring `www.`) is already known, built-in and supported ones included. */
  hasHost(url: string): boolean;
  /**
   * The name of another store whose id this address would get too (`a-b.pl` and `a.b.pl`). The two would share a session and
   * a place on the list, so only the first can be there.
   */
  takenBy(url: string): string | undefined;
  /**
   * Adds or replaces a store, with its addresses cleaned; false (nothing saved) for a recipe that could not be searched after
   * the next start or would take the place of another store. Throws, with the list as it was, when it cannot be saved.
   */
  upsert(r: StoreRecipe): boolean;
  /**
   * Removes the user's recipe (a replaced supported store comes back); nothing for a store that is not the user's. Throws as
   * `upsert` does.
   */
  remove(id: string): void;
  /** Called with the id of the store that was added, replaced or removed. */
  onChange(cb: (id: string) => void): void;
}

export function createStoreRegistry(deps: {
  builtIn: StoreAdapter[];
  /** Validated with `sanitizeSupported`; a built-in store with the same id wins. */
  supported?: StoreRecipe[];
  load: () => StoreRecipe[];
  save: (r: StoreRecipe[]) => void;
  /** As for `sanitizeRecipes` when loading; without it only selectors go unchecked. */
  isSelector?: (s: string) => boolean;
}): StoreRegistry {
  let recipes = deps.load();
  const isSelector = deps.isSelector ?? (() => true);
  const listeners: Array<(id: string) => void> = [];
  const commit = (next: StoreRecipe[], id: string): void => {
    // Saved first: the program must not go on with a list that the next start will not have.
    deps.save(next);
    recipes = next;
    for (const cb of listeners) cb(id);
  };
  const builtInIds = new Set(deps.builtIn.map((a) => a.id));
  const supported = (deps.supported ?? []).filter((r, i, list) => !builtInIds.has(r.id) && list.findIndex((o) => o.id === r.id) === i);
  const supportedRecipe = (id: string): StoreRecipe | undefined => supported.find((r) => r.id === id);
  // Shipping terms, search language and page language are facts about the shop, not about the page layout the user re-taught:
  // a user recipe over a supported one keeps them unless it has its own.
  const withShopFacts = (r: StoreRecipe): StoreRecipe => {
    const s = supportedRecipe(r.id);
    if (!s) return r;
    const shipping = r.shipping ?? s.shipping;
    const queryLang = r.queryLang ?? s.queryLang;
    const pageLang = r.pageLang ?? s.pageLang;
    return { ...r, ...(shipping ? { shipping } : {}), ...(queryLang ? { queryLang } : {}), ...(pageLang ? { pageLang } : {}) };
  };
  const userRecipe = (id: string): StoreRecipe | undefined => {
    const r = builtInIds.has(id) ? undefined : recipes.find((o) => o.id === id);
    return r && withShopFacts(r);
  };
  const all = (): StoreAdapter[] => [
    ...deps.builtIn,
    ...supported.filter((r) => !recipes.some((o) => o.id === r.id)).map((r) => adapterFromRecipe(r, { userAdded: false })),
    ...recipes.map((r) => adapterFromRecipe(withShopFacts(r))),
  ];
  const host = (url: string): string | null => {
    try {
      return bareHost(new URL(url).hostname);
    } catch {
      return null;
    }
  };

  const takenBy = (url: string): string | undefined => {
    const h = host(url);
    if (h === null) return undefined;
    const id = recipeIdForHost(url);
    return all().find((a) => a.id === id && host(a.homeUrl) !== h)?.name;
  };

  return {
    all,
    takenBy,
    find: (id) => all().find((a) => a.id === id),
    recipe: (id) => userRecipe(id) ?? supportedRecipe(id),
    source: (id) => {
      if (builtInIds.has(id)) return 'built-in';
      if (userRecipe(id)) return supportedRecipe(id) ? 'user-over-supported' : 'user';
      return supportedRecipe(id) ? 'supported' : undefined;
    },
    hasHost: (url) => {
      const h = host(url);
      return h !== null && all().some((a) => host(a.homeUrl) === h);
    },
    upsert: (r) => {
      // Saving what loading would drop loses the store on the next start, and the save after that
      // removes it from disk too.
      const [clean] = sanitizeRecipes([r], isSelector);
      if (!clean || clean.search.kind === 'relearn' || takenBy(clean.homeUrl) !== undefined) return false;
      commit(recipes.some((o) => o.id === clean.id) ? recipes.map((o) => (o.id === clean.id ? clean : o)) : [...recipes, clean], clean.id);
      return true;
    },
    remove: (id) => {
      if (!userRecipe(id)) return;
      commit(recipes.filter((r) => r.id !== id), id);
    },
    onChange: (cb) => {
      listeners.push(cb);
    },
  };
}
