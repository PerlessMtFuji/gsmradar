import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import type { StoreAdapter } from '../../src/core/adapter';
import { createStoreRegistry, recipeIdForHost, sanitizeRecipes, sanitizeSupported } from '../../src/core/recipeStore';
import type { StoreRecipe } from '../../src/shared/recipe';

const recipe = (over: Partial<StoreRecipe> = {}): StoreRecipe => ({
  version: 1,
  id: 'u-sklep-gsm-pl',
  name: 'Sklep GSM',
  homeUrl: 'https://www.sklep-gsm.pl/',
  loginUrl: 'https://www.sklep-gsm.pl/login',
  taughtAt: '2026-12-09T10:00:00.000Z',
  currency: 'PLN',
  vatMode: 'netto',
  search: { kind: 'url', template: 'https://www.sklep-gsm.pl/szukaj?q={query}' },
  card: '.product',
  fields: {
    title: { selector: '.name' },
    url: { selector: 'a', attr: 'href' },
    price: { selector: '.price' },
    availability: { selector: '' },
    image: { selector: 'img', from: 'img' },
    sku: { selector: '.sku' },
  },
  empty: { selector: '.no-results' },
  login: { mode: 'detected', selector: '.logout', requiresLogin: false },
  priceRate: 0.9,
  ...over,
});

const emptyDoc = new JSDOM('').window.document;
const ok = (s: string): boolean => {
  try {
    emptyDoc.querySelector(s);
    return true;
  } catch {
    return false;
  }
};
// Selector check without a DOM: anything but this marker counts as usable.
const usable = (s: string): boolean => s !== '!!bad!!';

describe('recipeIdForHost', () => {
  it('drops www and turns dots into hyphens', () => {
    expect(recipeIdForHost('https://www.sklep-gsm.pl/x')).toBe('u-sklep-gsm-pl');
    expect(recipeIdForHost('https://hurt.example.com')).toBe('u-hurt-example-com');
  });
});

describe('sanitizeRecipes', () => {
  it('returns nothing for input that is not a list', () => {
    expect(sanitizeRecipes(undefined, usable)).toEqual([]);
    expect(sanitizeRecipes({}, usable)).toEqual([]);
    expect(sanitizeRecipes('x', usable)).toEqual([]);
    expect(sanitizeRecipes([null, 5, 'x'], usable)).toEqual([]);
  });
  it('keeps the note that availability is a badge of unavailable products, and skips any other note', () => {
    const fields = recipe().fields;
    const badge = recipe({ fields: { ...fields, availability: { selector: '.off', whenAbsent: 'in-stock' } } });
    expect(sanitizeRecipes([badge], usable)).toEqual([badge]);
    const odd = { ...badge, fields: { ...fields, availability: { selector: '.off', whenAbsent: 'gone' } } };
    expect(sanitizeRecipes([odd], usable)).toEqual([]);
  });
  it('keeps where the number of pieces is, and skips a recipe with a senseless "small quantity"', () => {
    const fields = recipe().fields;
    const counted = (lastUpTo?: unknown) =>
      recipe({ fields: { ...fields, availability: { selector: '.off', whenAbsent: 'in-stock', count: { selector: 'input', attr: 'data-amount', ...(lastUpTo === undefined ? {} : { lastUpTo }) } } } } as never);
    for (const good of [counted(), counted(2)]) expect(sanitizeRecipes([good], usable)).toEqual([good]);
    for (const bad of [0, 1.5, '2']) expect(sanitizeRecipes([counted(bad)], usable)).toEqual([]);
  });
  it("keeps how to read a product's own page, and skips a recipe with a broken one", () => {
    const fields = recipe().fields;
    const good = recipe({ productPage: { card: 'main', fields: { title: fields.title, price: fields.price } } });
    expect(sanitizeRecipes([good], usable)).toEqual([good]);
    expect(sanitizeRecipes([{ ...good, productPage: { card: 'main' } }], usable)).toEqual([]);
  });
  describe('shipping and query language', () => {
    const shipping = {
      currency: 'PLN',
      vat: 'brutto',
      methods: [{ label: 'Kurier', cost: 15 }],
      checkedAt: '2026-12-10',
      sourceUrl: 'https://www.sklep-gsm.pl/dostawa',
    };
    it('keeps valid shipping and queryLang', () => {
      const r = recipe({ shipping: shipping as StoreRecipe['shipping'], queryLang: 'pl' });
      expect(sanitizeRecipes([r], usable)).toEqual([r]);
    });
    it('adds neither field to a recipe that had none (an old stores.json)', () => {
      const [r] = sanitizeRecipes([recipe()], usable);
      expect(r).not.toHaveProperty('shipping');
      expect(r).not.toHaveProperty('queryLang');
    });
    it('drops invalid shipping but keeps the store', () => {
      const broken = { ...recipe(), shipping: { ...shipping, methods: [] } };
      const [r] = sanitizeRecipes([broken], usable);
      expect(r).toEqual(recipe());
      expect(r).not.toHaveProperty('shipping');
    });
    it('drops shipping that points at a foreign host', () => {
      const broken = { ...recipe(), shipping: { ...shipping, sourceUrl: 'https://inny.pl/' } };
      expect(sanitizeRecipes([broken], usable)).toEqual([recipe()]);
    });
    it('keeps a pinned page language and drops one it does not know', () => {
      const pinned = { ...recipe(), pageLang: 'en' as const };
      expect(sanitizeRecipes([pinned], usable)).toEqual([pinned]);
      const [r] = sanitizeRecipes([{ ...recipe(), pageLang: 'de' }], usable);
      expect(r).toEqual(recipe());
      expect(r).not.toHaveProperty('pageLang');
    });
    it('drops an unknown queryLang but keeps the store', () => {
      const [r] = sanitizeRecipes([{ ...recipe(), queryLang: 'de' }], usable);
      expect(r).toEqual(recipe());
      expect(r).not.toHaveProperty('queryLang');
    });
  });
  it('keeps a good entry and skips a bad one beside it', () => {
    const bad = recipe({ id: 'u-other-pl', homeUrl: 'http://other.pl/' });
    expect(sanitizeRecipes([bad, recipe()], usable)).toEqual([recipe()]);
  });
  it('keeps an entry without optional fields and with other search/login/empty shapes', () => {
    const r = recipe({
      search: { kind: 'form', url: 'https://sklep-gsm.pl/', inputSelector: 'input[name=q]' },
      fields: { title: { selector: '.name' }, url: { selector: '' }, price: { selector: '.price' } },
      empty: { unsure: true },
      login: { mode: 'unknown' },
    });
    expect(sanitizeRecipes([r], usable)).toEqual([r]);
    expect(sanitizeRecipes([recipe({ login: { mode: 'none' } })], usable)).toHaveLength(1);
  });
  it('treats the empty field selector (the card itself) as valid even when isSelector says no', () => {
    expect(sanitizeRecipes([recipe()], (s) => s !== '')).toHaveLength(1);
  });

  it.each<[string, unknown]>([
    ['version', recipe({ version: 2 as never })],
    ['http homeUrl', recipe({ homeUrl: 'http://www.sklep-gsm.pl/' })],
    ['unparsable homeUrl', recipe({ homeUrl: 'nie url' })],
    ['id not from host', recipe({ id: 'u-inny-pl' })],
    ['template type', recipe({ search: { kind: 'url', template: 5 as never } })],
    ['form url type', recipe({ search: { kind: 'form', url: undefined as never, inputSelector: 'input' } })],
    ['loginUrl type', recipe({ loginUrl: null as never })],
    ['search kind', recipe({ search: { kind: 'magic' } as never })],
    ['bad card selector', recipe({ card: '!!bad!!' })],
    ['empty card selector', recipe({ card: '' })],
    ['bad field selector', recipe({ fields: { ...recipe().fields, price: { selector: '!!bad!!' } } })],
    ['bad optional field selector', recipe({ fields: { ...recipe().fields, sku: { selector: '!!bad!!' } } })],
    ['bad image selector', recipe({ fields: { ...recipe().fields, image: { selector: '!!bad!!', from: 'img' } } })],
    ['unknown image mode', recipe({ fields: { ...recipe().fields, image: { selector: 'img', from: 'css' as never } } })],
    ['bad input selector', recipe({ search: { kind: 'form', url: 'https://www.sklep-gsm.pl/', inputSelector: '!!bad!!' } })],
    ['empty input selector', recipe({ search: { kind: 'form', url: 'https://www.sklep-gsm.pl/', inputSelector: '' } })],
    ['bad submit selector', recipe({ search: { kind: 'form', url: 'https://www.sklep-gsm.pl/', inputSelector: 'input', submitSelector: '!!bad!!' } })],
    ['bad empty selector', recipe({ empty: { selector: '!!bad!!' } })],
    ['empty empty selector', recipe({ empty: { selector: '' } })],
    ['bad login selector', recipe({ login: { mode: 'detected', selector: '!!bad!!', requiresLogin: false } })],
    ['empty login selector', recipe({ login: { mode: 'detected', selector: '', requiresLogin: false } })],
    ['unknown login mode', recipe({ login: { mode: 'magic' } as never })],
    ['long selector', recipe({ card: 'a'.repeat(501) })],
    ['long attr', recipe({ fields: { ...recipe().fields, url: { selector: 'a', attr: 'h'.repeat(501) } } })],
    ['long name', recipe({ name: 'n'.repeat(81) })],
    ['empty name', recipe({ name: '' })],
    ['long taughtAt', recipe({ taughtAt: 't'.repeat(501) })],
    ['priceRate above 1', recipe({ priceRate: 1.1 })],
    ['priceRate below 0', recipe({ priceRate: -0.1 })],
    ['priceRate NaN', recipe({ priceRate: Number.NaN })],
    ['unknown currency', recipe({ currency: 'CHF' as never })],
    ['unknown vat mode', recipe({ vatMode: 'gross' as never })],
    ['missing fields', { ...recipe(), fields: undefined }],
  ])('skips an entry with a bad %s', (_name, entry) => {
    expect(sanitizeRecipes([entry], usable)).toEqual([]);
  });

  describe('addresses', () => {
    const FORM = { kind: 'form', url: 'https://www.sklep-gsm.pl/', inputSelector: 'input' } as const;
    const clean = (over: Partial<StoreRecipe>): StoreRecipe[] => sanitizeRecipes([recipe(over)], usable);

    it('drops login and session data from every address', () => {
      expect(clean({ loginUrl: 'https://www.sklep-gsm.pl/callback?code=DEMO#DEMO' })).toEqual([recipe({ loginUrl: 'https://www.sklep-gsm.pl/callback' })]);
      expect(clean({ search: { ...FORM, url: 'https://jan:DEMO@www.sklep-gsm.pl/szukaj?sid=DEMO' } })).toEqual([
        recipe({ search: { ...FORM, url: 'https://www.sklep-gsm.pl/szukaj' } }),
      ]);
      expect(clean({ search: { kind: 'url', template: 'https://www.sklep-gsm.pl/?q={query}&sid=DEMO#DEMO' } })).toEqual([
        recipe({ search: { kind: 'url', template: 'https://www.sklep-gsm.pl/?q={query}' } }),
      ]);
    });
    it('gives the home page for a page of another site, and https for http', () => {
      expect(clean({ loginUrl: 'https://evil.pl/login' })).toEqual([recipe({ loginUrl: 'https://www.sklep-gsm.pl/' })]);
      expect(clean({ loginUrl: 'http://www.sklep-gsm.pl/login' })).toEqual([recipe()]);
      expect(clean({ search: { ...FORM, url: 'https://evil.pl/' } })).toEqual([recipe({ search: FORM })]);
    });
    it('cleans the home address first, so nothing falls back to a dirty one', () => {
      const evil = 'https://evil.pl/';
      const [r] = clean({ homeUrl: 'https://jan:DEMO@www.sklep-gsm.pl/9f8e7d6c5b4a39281706?sid=DEMO#DEMO', loginUrl: evil, search: { ...FORM, url: evil } });
      expect(r).toEqual(recipe({ loginUrl: 'https://www.sklep-gsm.pl/', search: FORM }));
      expect(clean({ homeUrl: 'https://www.sklep-gsm.pl/pl?sid=DEMO', loginUrl: evil })).toEqual([
        recipe({ homeUrl: 'https://www.sklep-gsm.pl/pl', loginUrl: 'https://www.sklep-gsm.pl/pl' }),
      ]);
    });
    it.each([
      ['an unknown parameter', 'https://www.sklep-gsm.pl/?q={query}&dziwny=DEMO'],
      ['another site', 'https://evil.pl/?q={query}'],
      ['http', 'http://www.sklep-gsm.pl/?q={query}'],
      ['no phrase', 'https://www.sklep-gsm.pl/?q='],
      ['two phrases', 'https://www.sklep-gsm.pl/{query}?q={query}'],
    ])('keeps a store whose search address has %s, to be taught again', (_name, template) => {
      const kept = clean({ search: { kind: 'url', template } });
      expect(kept).toEqual([recipe({ search: { kind: 'relearn' } })]);
      // As saved, it loads again.
      expect(sanitizeRecipes(JSON.parse(JSON.stringify(kept)), usable)).toEqual(kept);
    });
  });

  it('accepts a name of exactly 80 and a selector of exactly 500 characters', () => {
    const r = recipe({ name: 'n'.repeat(80), card: 'a'.repeat(500) });
    expect(sanitizeRecipes([r], usable)).toEqual([r]);
  });
  it('keeps the first of two entries with the same id', () => {
    const second = recipe({ name: 'Drugi' });
    expect(sanitizeRecipes([recipe(), second], usable)).toEqual([recipe()]);
  });
  it('drops unknown extra fields, also in nested objects', () => {
    const dirty = {
      ...recipe(),
      evil: 'x',
      search: { kind: 'url', template: 'https://www.sklep-gsm.pl/?q={query}', extra: 1 },
      fields: { ...recipe().fields, title: { selector: '.name', onclick: 'alert(1)' } },
      empty: { selector: '.e', x: 1 },
      login: { mode: 'detected', selector: '.l', requiresLogin: true, y: 2 },
    };
    const [out] = sanitizeRecipes([dirty], usable);
    expect(out).toBeDefined();
    expect(out).not.toHaveProperty('evil');
    expect(out!.search).toEqual({ kind: 'url', template: 'https://www.sklep-gsm.pl/?q={query}' });
    expect(out!.fields.title).toEqual({ selector: '.name' });
    expect(out!.empty).toEqual({ selector: '.e' });
    expect(out!.login).toEqual({ mode: 'detected', selector: '.l', requiresLogin: true });
  });
  it('works with a real querySelector as the selector check', () => {
    expect(sanitizeRecipes([recipe({ card: '..' })], ok)).toEqual([]);
  });
});

const fakeAdapter = (id: string, homeUrl: string): StoreAdapter => ({
  id,
  name: id,
  homeUrl,
  loginUrl: homeUrl,
  defaultCurrency: 'PLN',
  defaultVatMode: 'netto',
  requiresLogin: false,
  selectors: { results: '.x', loggedIn: '.y' },
  startSearch: (query) => ({ kind: 'url', url: `${homeUrl}?q=${query}` }),
  extract: () => [],
});

describe('createStoreRegistry', () => {
  const builtIn = [fakeAdapter('gsmok', 'https://www.gsmok.pl/')];
  const make = (initial: StoreRecipe[] = []) => {
    const save = vi.fn();
    const registry = createStoreRegistry({ builtIn, load: () => initial, save });
    return { registry, save };
  };

  it('lists built-in stores first, then the user ones', () => {
    const { registry } = make([recipe()]);
    expect(registry.all().map((a) => a.id)).toEqual(['gsmok', 'u-sklep-gsm-pl']);
  });
  it('finds a user store as a user-added adapter and its recipe', () => {
    const { registry } = make([recipe()]);
    expect(registry.find('u-sklep-gsm-pl')?.userAdded).toBe(true);
    expect(registry.find('gsmok')?.userAdded).toBeUndefined();
    expect(registry.find('nope')).toBeUndefined();
    expect(registry.recipe('u-sklep-gsm-pl')).toEqual(recipe());
    expect(registry.recipe('gsmok')).toBeUndefined();
  });
  it('upsert saves the whole list, adds the store and calls onChange', () => {
    const { registry, save } = make();
    const cb = vi.fn();
    registry.onChange(cb);
    registry.upsert(recipe());
    expect(save).toHaveBeenCalledWith([recipe()]);
    expect(registry.all().map((a) => a.id)).toEqual(['gsmok', 'u-sklep-gsm-pl']);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith('u-sklep-gsm-pl');
  });
  it('upsert says it saved a recipe that loading would keep', () => {
    const { registry } = make();
    expect(registry.upsert(recipe())).toBe(true);
  });
  it('upsert refuses a recipe that loading would skip, and saves nothing', () => {
    const save = vi.fn();
    const registry = createStoreRegistry({ builtIn, load: () => [], save, isSelector: ok });
    const cb = vi.fn();
    registry.onChange(cb);
    const long = recipe({ search: { kind: 'url', template: `https://www.sklep-gsm.pl/szukaj?q={query}&t=${'x'.repeat(600)}` } });
    expect(registry.upsert(long)).toBe(false);
    expect(registry.upsert(recipe({ card: 'div[' }))).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(cb).not.toHaveBeenCalled();
    expect(registry.recipe('u-sklep-gsm-pl')).toBeUndefined();
  });
  it('upsert refuses a store that would have to be taught again', () => {
    const { registry, save } = make([recipe()]);
    expect(registry.upsert(recipe({ search: { kind: 'relearn' } }))).toBe(false);
    expect(registry.upsert(recipe({ search: { kind: 'url', template: 'https://www.sklep-gsm.pl/?q={query}&dziwny=1' } }))).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expect(registry.recipe('u-sklep-gsm-pl')).toEqual(recipe());
  });
  it('upsert saves and uses the cleaned recipe, not the one it was given', () => {
    const { registry, save } = make();
    const dirty = { ...recipe({ loginUrl: 'https://www.sklep-gsm.pl/login?code=DEMO#DEMO' }), notes: 'DEMO' };
    expect(registry.upsert(dirty)).toBe(true);
    expect(save).toHaveBeenCalledWith([recipe()]);
    expect(registry.recipe('u-sklep-gsm-pl')).toEqual(recipe());
    expect(registry.find('u-sklep-gsm-pl')?.loginUrl).toBe('https://www.sklep-gsm.pl/login');
  });
  it('keeps a store to be taught again on the list, also when another one is saved', () => {
    const old = recipe({ id: 'u-inny-pl', name: 'Inny', homeUrl: 'https://inny.pl/', loginUrl: 'https://inny.pl/l', search: { kind: 'relearn' } });
    const { registry, save } = make([old]);
    expect(registry.find('u-inny-pl')).toMatchObject({ name: 'Inny', needsReteach: true });
    expect(registry.recipe('u-inny-pl')).toEqual(old);
    registry.upsert(recipe());
    expect(save).toHaveBeenLastCalledWith([old, recipe()]);
    const taught = { ...old, search: { kind: 'url' as const, template: 'https://inny.pl/?q={query}' } };
    expect(registry.upsert(taught)).toBe(true);
    expect(save).toHaveBeenLastCalledWith([taught, recipe()]);
    expect(registry.find('u-inny-pl')).not.toHaveProperty('needsReteach');
  });
  it('keeps the list as it was when it cannot be saved', () => {
    const save = vi.fn(() => {
      throw new Error('dysk pełny');
    });
    const registry = createStoreRegistry({ builtIn, load: () => [recipe()], save });
    const cb = vi.fn();
    registry.onChange(cb);
    expect(() => registry.upsert(recipe({ name: 'Nowa nazwa' }))).toThrow('dysk pełny');
    expect(registry.recipe('u-sklep-gsm-pl')?.name).toBe(recipe().name);
    expect(() => registry.remove('u-sklep-gsm-pl')).toThrow('dysk pełny');
    expect(registry.find('u-sklep-gsm-pl')).toBeDefined();
    expect(cb).not.toHaveBeenCalled();
  });
  it('never lets a store take the place of another one whose address makes the same id', () => {
    const at = (host: string, name: string) =>
      recipe({ name, homeUrl: `https://${host}/`, loginUrl: `https://${host}/`, search: { kind: 'url', template: `https://${host}/?q={query}` } });
    // `www.sklep-gsm.pl` and `sklep.gsm.pl` are both u-sklep-gsm-pl.
    const { registry, save } = make([at('www.sklep-gsm.pl', 'Pierwsza')]);
    expect(registry.takenBy('https://sklep.gsm.pl/')).toBe('Pierwsza');
    expect(registry.hasHost('https://sklep.gsm.pl/')).toBe(false);
    expect(registry.upsert(at('sklep.gsm.pl', 'Druga'))).toBe(false);
    expect(save).not.toHaveBeenCalled();
    // The same store, with www or without it, is no other store.
    expect(registry.takenBy('https://sklep-gsm.pl/')).toBeUndefined();
    expect(registry.upsert(at('sklep-gsm.pl', 'Od nowa'))).toBe(true);
    expect(registry.recipe('u-sklep-gsm-pl')?.name).toBe('Od nowa');
    expect(registry.takenBy('https://calkiem-inny.pl/')).toBeUndefined();
    expect(registry.takenBy('to nie adres')).toBeUndefined();
  });
  it('upsert replaces the entry with the same id', () => {
    const { registry, save } = make([recipe()]);
    registry.upsert(recipe({ name: 'Nowa nazwa' }));
    expect(save).toHaveBeenLastCalledWith([recipe({ name: 'Nowa nazwa' })]);
    expect(registry.all()).toHaveLength(2);
    expect(registry.find('u-sklep-gsm-pl')?.name).toBe('Nowa nazwa');
  });
  it('remove saves without the store and calls onChange', () => {
    const other = recipe({ id: 'u-inny-pl', homeUrl: 'https://inny.pl/', loginUrl: 'https://inny.pl/l', search: { kind: 'url', template: 'https://inny.pl/?q={query}' } });
    const { registry, save } = make([recipe(), other]);
    const cb = vi.fn();
    registry.onChange(cb);
    registry.remove('u-sklep-gsm-pl');
    expect(save).toHaveBeenCalledWith([other]);
    expect(registry.find('u-sklep-gsm-pl')).toBeUndefined();
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith('u-sklep-gsm-pl');
  });
  it('hasHost covers built-in and added stores, ignoring www', () => {
    const { registry } = make([recipe()]);
    expect(registry.hasHost('https://www.gsmok.pl/abc')).toBe(true);
    expect(registry.hasHost('https://gsmok.pl/abc')).toBe(true);
    expect(registry.hasHost('https://sklep-gsm.pl/')).toBe(true);
    expect(registry.hasHost('https://obca.pl/')).toBe(false);
    expect(registry.hasHost('nie url')).toBe(false);
  });
});

describe('sanitizeSupported', () => {
  const supportedRecipe = (over: Partial<StoreRecipe> = {}) => recipe({ vatMode: 'netto', login: { mode: 'none' }, ...over });
  it('keeps a valid recipe without login', () => {
    expect(sanitizeSupported([supportedRecipe()], usable)).toEqual([supportedRecipe()]);
  });
  it('rejects an unknown vat mode', () => {
    expect(sanitizeSupported([supportedRecipe({ vatMode: 'nieznane' })], usable)).toEqual([]);
  });
  it('rejects any login mode but none', () => {
    expect(sanitizeSupported([recipe({ login: { mode: 'detected', selector: '.logout', requiresLogin: false } })], usable)).toEqual([]);
    expect(sanitizeSupported([supportedRecipe({ login: { mode: 'unknown' } })], usable)).toEqual([]);
  });
  it('rejects a recipe without a search it can run', () => {
    const search = { kind: 'url' as const, template: 'https://www.sklep-gsm.pl/?q={query}&dziwny=1' };
    expect(sanitizeSupported([supportedRecipe({ search }), supportedRecipe({ search: { kind: 'relearn' } })], usable)).toEqual([]);
  });
  it('rejects what sanitizeRecipes rejects', () => {
    expect(sanitizeSupported([supportedRecipe({ card: '!!bad!!' })], usable)).toEqual([]);
  });
});

describe('createStoreRegistry with supported stores', () => {
  const builtIn = [fakeAdapter('gsmok', 'https://www.gsmok.pl/')];
  const supported = recipe({ login: { mode: 'none' } });
  const other = recipe({ id: 'u-inny-pl', name: 'Inny', homeUrl: 'https://inny.pl/', loginUrl: 'https://inny.pl/l', search: { kind: 'url', template: 'https://inny.pl/?q={query}' } });
  const mine = recipe({ name: 'Moja wersja' });
  const make = (user: StoreRecipe[] = [], sup: StoreRecipe[] = [supported]) => {
    const save = vi.fn();
    const registry = createStoreRegistry({ builtIn, supported: sup, load: () => user, save });
    return { registry, save };
  };

  it('lists built-in, then supported, then user stores', () => {
    const { registry } = make([other]);
    expect(registry.all().map((a) => a.id)).toEqual(['gsmok', 'u-sklep-gsm-pl', 'u-inny-pl']);
  });
  it('shows a user recipe in place of the supported one with the same id, at the user position', () => {
    const { registry } = make([mine]);
    expect(registry.all().map((a) => a.id)).toEqual(['gsmok', 'u-sklep-gsm-pl']);
    expect(registry.find('u-sklep-gsm-pl')?.name).toBe('Moja wersja');
    expect(registry.recipe('u-sklep-gsm-pl')).toEqual(mine);
  });
  it('marks supported adapters as not user-added and user ones as added', () => {
    const { registry } = make([other]);
    expect(registry.find('u-sklep-gsm-pl')?.userAdded).toBe(false);
    expect(registry.find('u-inny-pl')?.userAdded).toBe(true);
    expect(registry.recipe('u-sklep-gsm-pl')).toEqual(supported);
  });
  it('tells the source of each store', () => {
    const { registry } = make([other]);
    expect(registry.source('gsmok')).toBe('built-in');
    expect(registry.source('u-sklep-gsm-pl')).toBe('supported');
    expect(registry.source('u-inny-pl')).toBe('user');
    expect(registry.source('nope')).toBeUndefined();
    expect(make([mine]).registry.source('u-sklep-gsm-pl')).toBe('user-over-supported');
  });
  it('keeps the supported shipping terms and search language under a user recipe that has none (re-taught layout)', () => {
    const shipping = {
      currency: 'PLN' as const, vat: 'brutto' as const, freeFrom: 300, methods: [{ label: 'Kurier', cost: 15 }],
      checkedAt: '2026-12-10', sourceUrl: 'https://sklep-gsm.pl/dostawa',
    };
    const { registry } = make([mine], [{ ...supported, shipping, queryLang: 'en' }]);
    expect(registry.source('u-sklep-gsm-pl')).toBe('user-over-supported');
    expect(registry.find('u-sklep-gsm-pl')).toMatchObject({ name: 'Moja wersja', shipping, queryLang: 'en' });
    expect(registry.recipe('u-sklep-gsm-pl')).toEqual({ ...mine, shipping, queryLang: 'en' });
    // The user's own values win.
    const own = { ...mine, queryLang: 'pl' as const };
    expect(make([own], [{ ...supported, shipping, queryLang: 'en' }]).registry.find('u-sklep-gsm-pl')?.queryLang).toBe('pl');
  });
  it('lets a built-in store win over a supported one with the same id', () => {
    const registry = createStoreRegistry({ builtIn: [fakeAdapter('u-sklep-gsm-pl', 'https://www.sklep-gsm.pl/')], supported: [supported], load: () => [], save: vi.fn() });
    expect(registry.all().map((a) => a.id)).toEqual(['u-sklep-gsm-pl']);
    expect(registry.source('u-sklep-gsm-pl')).toBe('built-in');
    expect(registry.recipe('u-sklep-gsm-pl')).toBeUndefined();
  });
  it('knows the host of a supported store', () => {
    expect(make().registry.hasHost('https://sklep-gsm.pl/x')).toBe(true);
  });
  it('upsert on a supported id saves a user recipe that replaces it', () => {
    const { registry, save } = make();
    const cb = vi.fn();
    registry.onChange(cb);
    expect(registry.upsert(mine)).toBe(true);
    expect(save).toHaveBeenCalledWith([mine]);
    expect(registry.source('u-sklep-gsm-pl')).toBe('user-over-supported');
    expect(cb).toHaveBeenCalledWith('u-sklep-gsm-pl');
  });
  it('remove on a replaced store brings the supported version back', () => {
    const { registry, save } = make([mine]);
    registry.remove('u-sklep-gsm-pl');
    expect(save).toHaveBeenCalledWith([]);
    expect(registry.source('u-sklep-gsm-pl')).toBe('supported');
    expect(registry.recipe('u-sklep-gsm-pl')).toEqual(supported);
    expect(registry.find('u-sklep-gsm-pl')?.userAdded).toBe(false);
  });
  it('remove on a purely supported store does nothing: no save, no change event', () => {
    const { registry, save } = make();
    const cb = vi.fn();
    registry.onChange(cb);
    registry.remove('u-sklep-gsm-pl');
    expect(save).not.toHaveBeenCalled();
    expect(cb).not.toHaveBeenCalled();
    expect(registry.source('u-sklep-gsm-pl')).toBe('supported');
  });
});
