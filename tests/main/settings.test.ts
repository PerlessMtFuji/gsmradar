import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { loadRecipes, saveRecipes, saveSettings } from '../../src/main/settings';
import type { StoreRecipe } from '../../src/shared/recipe';
import { dropStore, enableStore, sanitizeLexicon, sanitizeSettings, selectedStores } from '../../src/shared/settings';
import { DEFAULT_SETTINGS } from '../../src/shared/types';

const userData = vi.hoisted(() => ({ dir: '' }));
vi.mock('electron', () => ({ app: { getPath: () => userData.dir } }));
userData.dir = mkdtempSync(join(tmpdir(), 'wycena-settings-'));
afterAll(() => rmSync(userData.dir, { recursive: true, force: true }));

const sample: StoreRecipe = {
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
  fields: { title: { selector: '.name' }, url: { selector: 'a', attr: 'href' }, price: { selector: '.price' } },
  empty: { unsure: true },
  login: { mode: 'none' },
  priceRate: 1,
};

describe('loadRecipes / saveRecipes', () => {
  it('returns an empty list when stores.json does not exist', () => {
    expect(loadRecipes()).toEqual([]);
  });
  it('returns an empty list for garbage in the file', () => {
    writeFileSync(join(userData.dir, 'stores.json'), '{ not json', 'utf8');
    expect(loadRecipes()).toEqual([]);
    writeFileSync(join(userData.dir, 'stores.json'), '"x"', 'utf8');
    expect(loadRecipes()).toEqual([]);
  });
  it('writes and reads back, skipping a bad entry', () => {
    saveRecipes([sample]);
    expect(JSON.parse(readFileSync(join(userData.dir, 'stores.json'), 'utf8'))).toEqual([sample]);
    expect(loadRecipes()).toEqual([sample]);
    writeFileSync(join(userData.dir, 'stores.json'), JSON.stringify([{ ...sample, card: '..' }, sample]), 'utf8');
    expect(loadRecipes()).toEqual([sample]);
  });
});

describe('saveSettings', () => {
  it('gives the new settings back even when they cannot be written, so switching the counter off holds until the program closes', () => {
    const dir = userData.dir;
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // A file where the folder should be: nothing can be written under it.
    userData.dir = join(dir, 'plik');
    writeFileSync(userData.dir, '');
    try {
      expect(saveSettings({ ...DEFAULT_SETTINGS, countUse: false }).countUse).toBe(false);
      expect(log).toHaveBeenCalledTimes(1);
    } finally {
      userData.dir = dir;
      log.mockRestore();
    }
  });
});

describe('sanitizeSettings', () => {
  it('falls back to defaults when nothing is stored', () => {
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
  });
  it('raises a timeout below 5 s', () => {
    expect(sanitizeSettings({ timeoutMs: 1 }).timeoutMs).toBe(5000);
  });
  it('caps a timeout above 60 s', () => {
    expect(sanitizeSettings({ timeoutMs: 999999 }).timeoutMs).toBe(60000);
  });
  it('replaces fields of the wrong type with defaults', () => {
    expect(sanitizeSettings({ compareVat: 'x', enabledStores: 'gsmok' })).toEqual(DEFAULT_SETTINGS);
    // The counter quotes customers brutto, so that is what a fresh install compares.
    expect(DEFAULT_SETTINGS.compareVat).toBe('brutto');
  });
  it('keeps valid settings as they are', () => {
    expect(sanitizeSettings({ enabledStores: ['gsmok'], timeoutMs: 20000, compareVat: 'brutto' })).toEqual({
      enabledStores: ['gsmok'],
      timeoutMs: 20000,
      compareVat: 'brutto',
      sort: 'price-asc',
      onlyAvailable: true,
      rawResults: false,
      useSynonyms: true,
      useVariants: true,
      shippingOverrides: {},
      openOffersInBrowser: true,
      resultScale: 100,
      resultView: 'list',
      startDone: true,
      countUse: true,
      countNoticeSeen: false,
    });
  });
  it('starts onboarding only for someone without stores from an earlier version', () => {
    expect(sanitizeSettings({}).startDone).toBe(false);
    expect(sanitizeSettings({ enabledStores: [] }).startDone).toBe(false);
    expect(sanitizeSettings({ enabledStores: ['gsmok'] }).startDone).toBe(true);
    expect(sanitizeSettings({ enabledStores: ['gsmok'], startDone: false }).startDone).toBe(false);
    expect(sanitizeSettings({ enabledStores: [], startDone: true }).startDone).toBe(true);
    expect(sanitizeSettings({ enabledStores: ['gsmok'], startDone: 'x' }).startDone).toBe(true);
  });
  it('keeps the result size within 80–160 % in steps of 10, and the view one of list and grid', () => {
    expect(sanitizeSettings({})).toMatchObject({ resultScale: 100, resultView: 'list' });
    expect(sanitizeSettings({ resultScale: 130, resultView: 'grid' })).toMatchObject({ resultScale: 130, resultView: 'grid' });
    expect(sanitizeSettings({ resultScale: 1000 }).resultScale).toBe(160);
    expect(sanitizeSettings({ resultScale: 5 }).resultScale).toBe(80);
    expect(sanitizeSettings({ resultScale: 85 }).resultScale).toBe(90);
    expect(sanitizeSettings({ resultScale: 'x' }).resultScale).toBe(100);
    expect(sanitizeSettings({ resultScale: Number.NaN }).resultScale).toBe(100);
    expect(sanitizeSettings({ resultView: 'kafle' }).resultView).toBe('list');
  });
  it('selects no store on its own, and ignores the old list of switched-off stores', () => {
    expect(DEFAULT_SETTINGS.enabledStores).toEqual([]);
    const clean = sanitizeSettings({ disabledStores: ['gsmok'] });
    expect(clean).toEqual(DEFAULT_SETTINGS);
    expect('disabledStores' in clean).toBe(false);
  });
  it('keeps each selected store once and drops entries that are not ids', () => {
    expect(sanitizeSettings({ enabledStores: ['a', 'a', 'b'] }).enabledStores).toEqual(['a', 'b']);
    expect(sanitizeSettings({ enabledStores: ['a', 5] }).enabledStores).toEqual([]);
  });
  it('defaults the sort to cheapest first with available offers on top', () => {
    expect(sanitizeSettings({})).toMatchObject({ sort: 'price-asc' });
  });
  it('keeps a valid sort', () => {
    expect(sanitizeSettings({ sort: 'price-desc' })).toMatchObject({ sort: 'price-desc' });
  });
  it('replaces an unknown sort with the default, and drops the former "available first"', () => {
    const s = sanitizeSettings({ sort: 'cheapest', availableFirst: false });
    expect(s.sort).toBe('price-asc');
    expect(s).not.toHaveProperty('availableFirst');
  });
});

describe('sanitizeSettings shippingOverrides', () => {
  const ok = { freeFrom: 150, cost: 12.5, setAt: '2026-12-10' };
  it('defaults to an empty object for settings saved by an older version', () => {
    expect(sanitizeSettings({ compareVat: 'netto' }).shippingOverrides).toEqual({});
    expect(DEFAULT_SETTINGS.shippingOverrides).toEqual({});
  });
  it('keeps valid overrides, including a null threshold', () => {
    const o = { a: ok, b: { freeFrom: null, cost: 0, setAt: '2026-01-02' } };
    expect(sanitizeSettings({ shippingOverrides: o }).shippingOverrides).toEqual(o);
  });
  it.each([
    ['negative cost', { ...ok, cost: -1 }],
    ['zero threshold', { ...ok, freeFrom: 0 }],
    ['negative threshold', { ...ok, freeFrom: -5 }],
    ['undefined threshold', { cost: 1, setAt: '2026-12-10' }],
    ['bad date', { ...ok, setAt: '10.12.2026' }],
    ['non-numeric cost', { ...ok, cost: '12' }],
    ['non-finite cost', { ...ok, cost: Infinity }],
    ['not an object', 'x'],
  ])('drops an entry with %s but keeps the others', (_n, bad) => {
    expect(sanitizeSettings({ shippingOverrides: { bad, good: ok } }).shippingOverrides).toEqual({ good: ok });
  });
  it('falls back to {} for a non-object value', () => {
    expect(sanitizeSettings({ shippingOverrides: [ok] }).shippingOverrides).toEqual({});
    expect(sanitizeSettings({ shippingOverrides: 5 }).shippingOverrides).toEqual({});
  });
});

describe('sanitizeLexicon', () => {
  const fallback = { synonyms: [['lcd', 'ekran']], variants: ['pro'] };

  it('keeps a well-formed lexicon', () => {
    const lexicon = { synonyms: [['bateria', 'akumulator']], variants: ['max'] };
    expect(sanitizeLexicon(lexicon, fallback)).toEqual(lexicon);
  });
  it('falls back when the file content is not a lexicon', () => {
    expect(sanitizeLexicon({ synonyms: 'lcd' }, fallback)).toEqual(fallback);
    expect(sanitizeLexicon(null, fallback)).toEqual(fallback);
    expect(sanitizeLexicon({ synonyms: [['a', 1]], variants: [] }, fallback)).toEqual(fallback);
  });
  it('trims phrases and drops empty phrases and groups', () => {
    const raw = { synonyms: [['  lcd ', 'tylna   klapka', ''], ['  ', '!!']], variants: [' pro', ''] };
    expect(sanitizeLexicon(raw, fallback)).toEqual({ synonyms: [['lcd', 'tylna klapka']], variants: ['pro'] });
  });
});

describe('store selection', () => {
  const stores = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const picked = { ...DEFAULT_SETTINGS, enabledStores: ['c', 'zzz', 'a'] };

  it('lists the selected stores in the order of the store list, without unknown ids', () => {
    expect(selectedStores(stores, picked)).toEqual([{ id: 'a' }, { id: 'c' }]);
    expect(selectedStores(stores, DEFAULT_SETTINGS)).toEqual([]);
  });
  it('selects a store once', () => {
    expect(enableStore(picked, 'b').enabledStores).toEqual(['c', 'zzz', 'a', 'b']);
    expect(enableStore(picked, 'a')).toBe(picked);
  });
  it('drops a store from the selection', () => {
    expect(dropStore(picked, 'c').enabledStores).toEqual(['zzz', 'a']);
    expect(dropStore(picked, 'b')).toBe(picked);
  });
});

describe('sanitizeSettings: where offers open', () => {
  it("opens offers in the user's browser unless they switched it off", () => {
    expect(sanitizeSettings({}).openOffersInBrowser).toBe(true);
    expect(sanitizeSettings({ openOffersInBrowser: false }).openOffersInBrowser).toBe(false);
    expect(sanitizeSettings({ openOffersInBrowser: 'yes' }).openOffersInBrowser).toBe(true);
  });
});

describe('sanitizeSettings: the usage counter', () => {
  it('counts by default, but only once the user has been told', () => {
    expect(sanitizeSettings({})).toMatchObject({ countUse: true, countNoticeSeen: false });
  });
  it('keeps the choice of a user who switched it off', () => {
    expect(sanitizeSettings({ countUse: false, countNoticeSeen: true })).toMatchObject({ countUse: false, countNoticeSeen: true });
  });
  it('falls back to the defaults for anything that is not true or false', () => {
    expect(sanitizeSettings({ countUse: 'nie', countNoticeSeen: 1 })).toMatchObject({ countUse: true, countNoticeSeen: false });
  });
});
