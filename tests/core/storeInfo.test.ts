import { describe, expect, it } from 'vitest';
import { adapters } from '../../src/adapters';
import { createStoreRegistry, sanitizeSupported } from '../../src/core/recipeStore';
import { storeInfos } from '../../src/core/storeInfo';
import type { StoreRecipe } from '../../src/shared/recipe';
import { supportedRaw } from '../../src/stores/supported';

const recipe = (host: string, name: string, mode: 'none' | 'unknown'): StoreRecipe => ({
  version: 1,
  id: `u-${host.replace(/\./g, '-')}`,
  name,
  homeUrl: `https://www.${host}/`,
  loginUrl: `https://www.${host}/login`,
  taughtAt: '2026-12-09T10:00:00.000Z',
  currency: 'PLN',
  vatMode: 'netto',
  search: { kind: 'url', template: `https://www.${host}/szukaj?q={query}` },
  card: '.product',
  fields: { title: { selector: '.name' }, url: { selector: 'a', attr: 'href' }, price: { selector: '.price' } },
  empty: { unsure: true },
  login: { mode },
  priceRate: 1,
});

const registry = createStoreRegistry({
  builtIn: adapters,
  supported: sanitizeSupported(supportedRaw, () => true),
  load: () => [recipe('sklep-gsm.pl', 'Sklep GSM', 'none'), recipe('drugi-sklep.pl', 'Drugi sklep', 'unknown')],
  save: () => {},
});

const info = (id: string) => storeInfos(registry).find((s) => s.id === id)!;

describe('storeInfos', () => {
  it('marks the stores whose prices need a login', () => {
    expect(storeInfos(registry).filter((s) => s.pricesNeedLogin).map((s) => s.id).sort()).toEqual(['ccsonline', 'mobileparts']);
  });
  it('marks the stores whose login cannot be checked', () => {
    for (const s of storeInfos(registry).filter((x) => x.supported)) expect(s.loginUnchecked).toBe(true);
    expect(info('gsmok').loginUnchecked).toBeUndefined();
    expect(info('u-drugi-sklep-pl').loginUnchecked).toBe(true);
    // The user said this one has no login.
    expect(info('u-sklep-gsm-pl').loginUnchecked).toBeUndefined();
  });
});
