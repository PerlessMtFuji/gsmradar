import type { StoreInfo } from '../shared/api';
import type { StoreRegistry } from './recipeStore';

/** What the main window needs to know about each store, read from the registry. */
export const storeInfos = (registry: StoreRegistry): StoreInfo[] =>
  registry.all().map(({ id, name, userAdded, defaultCurrency, shipping, loginCheck, requiresLogin, guestPrices }) => {
    const source = registry.source(id);
    const loginUnchecked = loginCheck === 'unknown' || (loginCheck === 'none' && source === 'supported');
    return {
      id,
      name,
      userAdded: userAdded === true,
      supported: source === 'supported',
      overridesSupported: source === 'user-over-supported',
      currency: defaultCurrency,
      ...(shipping ? { shipping } : {}),
      ...(loginUnchecked ? { loginUnchecked: true as const } : {}),
      ...(requiresLogin || guestPrices === false ? { pricesNeedLogin: true as const } : {}),
    };
  });
