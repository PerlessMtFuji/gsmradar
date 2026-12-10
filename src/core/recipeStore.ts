import { type FieldRead, type ImageRead, MAX_RECIPE_TEXT, type RecipeFields, type RecipeLogin, type RecipeSearch, type StoreRecipe } from '../shared/recipe';
import { type QueryLang, sanitizeShipping } from '../shared/shipping';
import type { Currency, VatMode } from '../shared/types';
import type { StoreAdapter } from './adapter';
import { isStoreUrl } from './diagnostics';
import { adapterFromRecipe } from './recipeAdapter';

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

/** A page of the store, over https. */
function storeHttps(homeUrl: string, url: unknown): url is string {
  if (!text(url)) return false;
  try {
    return new URL(url).protocol === 'https:' && isStoreUrl(homeUrl, url);
  } catch {
    return false;
  }
}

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
  need(text(r.homeUrl));
  const homeUrl = r.homeUrl as string;
  let id: string;
  try {
    need(new URL(homeUrl).protocol === 'https:');
    id = recipeIdForHost(homeUrl);
  } catch {
    throw new Skip();
  }
  need(r.id === id);
  need(text(r.name, MAX_NAME) && r.name !== '');
  need(storeHttps(homeUrl, r.loginUrl));
  need(text(r.taughtAt));
  need(typeof r.currency === 'string' && CURRENCIES.includes(r.currency));
  need(typeof r.vatMode === 'string' && VAT_MODES.includes(r.vatMode));
  need(typeof r.priceRate === 'number' && r.priceRate >= 0 && r.priceRate <= 1);

  need(isObj(r.search));
  const s = r.search as Obj;
  let search: RecipeSearch;
  if (s.kind === 'url') {
    const template = s.template;
    need(text(template) && template.split('{query}').length === 2);
    need(storeHttps(homeUrl, (template as string).replace('{query}', 'x')));
    search = { kind: 'url', template: template as string };
  } else {
    need(s.kind === 'form');
    need(storeHttps(homeUrl, s.url));
    const inputSelector = sel(s.inputSelector);
    search =
      s.submitSelector === undefined
        ? { kind: 'form', url: s.url as string, inputSelector }
        : { kind: 'form', url: s.url as string, inputSelector, submitSelector: sel(s.submitSelector) };
  }

  const card = sel(r.card);

  need(isObj(r.fields));
  const f = r.fields as Obj;
  const fields: RecipeFields = { title: field(f.title), url: field(f.url), price: field(f.price) };
  if (f.availability !== undefined) {
    fields.availability = field(f.availability);
    const whenAbsent = (f.availability as Obj).whenAbsent;
    if (whenAbsent !== undefined) {
      need(whenAbsent === 'in-stock');
      fields.availability.whenAbsent = 'in-stock';
    }
  }
  if (f.sku !== undefined) fields.sku = field(f.sku);
  if (f.image !== undefined) {
    need(isObj(f.image));
    const i = f.image as Obj;
    need(i.from === 'img' || i.from === 'background');
    const image: ImageRead = { selector: fieldSel(i.selector), from: i.from as 'img' | 'background' };
    fields.image = image;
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

  return {
    version: 1,
    id,
    name: r.name as string,
    homeUrl,
    loginUrl: r.loginUrl as string,
    taughtAt: r.taughtAt as string,
    currency: r.currency as Currency,
    vatMode: r.vatMode as VatMode,
    search,
    card,
    fields,
    empty,
    login,
    priceRate: r.priceRate as number,
    ...(shipping ? { shipping } : {}),
    ...(queryLang ? { queryLang } : {}),
  };
}

/** The valid entries of what stores.json held; everything else is skipped. `isSelector` says whether a selector can be used at all. */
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

export interface StoreRegistry {
  /** Built-in stores, then the user's own. */
  all(): StoreAdapter[];
  find(id: string): StoreAdapter | undefined;
  recipe(id: string): StoreRecipe | undefined;
  /** Whether a store with this address (ignoring `www.`) is already known, built-in ones included. */
  hasHost(url: string): boolean;
  /** Adds or replaces a store; false (nothing saved) for a recipe the next start would skip when loading. */
  upsert(r: StoreRecipe): boolean;
  remove(id: string): void;
  /** Called with the id of the store that was added, replaced or removed. */
  onChange(cb: (id: string) => void): void;
}

export function createStoreRegistry(deps: {
  builtIn: StoreAdapter[];
  load: () => StoreRecipe[];
  save: (r: StoreRecipe[]) => void;
  /** As for `sanitizeRecipes` when loading; without it only selectors go unchecked. */
  isSelector?: (s: string) => boolean;
}): StoreRegistry {
  let recipes = deps.load();
  const isSelector = deps.isSelector ?? (() => true);
  const listeners: Array<(id: string) => void> = [];
  const commit = (next: StoreRecipe[], id: string): void => {
    recipes = next;
    deps.save(recipes);
    for (const cb of listeners) cb(id);
  };
  const all = (): StoreAdapter[] => [...deps.builtIn, ...recipes.map(adapterFromRecipe)];
  const host = (url: string): string | null => {
    try {
      return bareHost(new URL(url).hostname);
    } catch {
      return null;
    }
  };

  return {
    all,
    find: (id) => all().find((a) => a.id === id),
    recipe: (id) => recipes.find((r) => r.id === id),
    hasHost: (url) => {
      const h = host(url);
      return h !== null && all().some((a) => host(a.homeUrl) === h);
    },
    upsert: (r) => {
      // Saving what loading would drop loses the store on the next start, and the save after that
      // removes it from disk too.
      if (sanitizeRecipes([r], isSelector).length !== 1) return false;
      commit(recipes.some((o) => o.id === r.id) ? recipes.map((o) => (o.id === r.id ? r : o)) : [...recipes, r], r.id);
      return true;
    },
    remove: (id) => commit(recipes.filter((r) => r.id !== id), id),
    onChange: (cb) => {
      listeners.push(cb);
    },
  };
}
