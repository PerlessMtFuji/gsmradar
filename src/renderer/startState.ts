import type { StoreInfo } from '../shared/api';
import type { StoreStatus } from '../shared/types';
import { storeState } from './storesView';

// Pure state of the login card: which stores have a row, and when onboarding ends by itself.

/** A login request, or prices a guest sees: the store gets a row on the card. */
function wantsRow(status: StoreStatus | undefined): boolean {
  return status?.kind === 'login' || (status?.kind === 'ok' && status.guest);
}

/**
 * The rows of the card after new statuses: id → whether "Zaloguj" was clicked. A row stays (with its click) until
 * the results confirm a login (ok, not guest) or the store is no longer selected. In the order of `selected`.
 */
export function loginRowsAfter(
  rows: ReadonlyMap<string, boolean>,
  selected: readonly string[],
  statuses: ReadonlyMap<string, StoreStatus>,
): Map<string, boolean> {
  const next = new Map<string, boolean>();
  for (const id of selected) {
    const status = statuses.get(id);
    const loggedIn = status?.kind === 'ok' && !status.guest;
    if (!loggedIn && (rows.has(id) || wantsRow(status))) next.set(id, rows.get(id) ?? false);
  }
  return next;
}

/**
 * Onboarding ends by itself when every selected store finished (results or needs the user), at least one gave
 * results, and nothing is left for the card to say: no rows, no store whose login cannot be checked.
 */
export function startEnds(
  selected: readonly StoreInfo[],
  statuses: ReadonlyMap<string, StoreStatus>,
  rows: ReadonlyMap<string, boolean>,
): boolean {
  if (rows.size > 0) return false;
  let results = false;
  for (const store of selected) {
    const status = statuses.get(store.id);
    const state = storeState(status);
    if (state !== 'done' && state !== 'action') return false;
    if (store.loginUnchecked || wantsRow(status)) return false;
    if (status?.kind === 'ok') results = true;
  }
  return results;
}
