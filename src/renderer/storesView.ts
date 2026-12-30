import { statusLabel } from '../core/runner';
import type { StoreStatus } from '../shared/types';
import { el, ownStoreMarker, star } from './view';

// Store names and error messages are only ever written through textContent / dataset — never as markup.

export type StoreState = 'idle' | 'busy' | 'done' | 'action';

/** undefined → idle; queued/searching → busy; ok/empty → done; login/challenge/error/timeout → action. */
export function storeState(status: StoreStatus | undefined): StoreState {
  if (!status) return 'idle';
  switch (status.kind) {
    case 'queued':
    case 'searching':
      return 'busy';
    case 'ok':
    case 'empty':
      return 'done';
    case 'login':
    case 'challenge':
    case 'error':
    case 'timeout':
      return 'action';
  }
}

/** What the user should do about the store, or null. The first notice that applies wins. */
export function storeNotice(status: StoreStatus | undefined, inCard = false): string | null {
  if (!status) return null;
  // A store with a row on the login card leaves the login (and guest prices) to the card.
  if (status.kind === 'login') return inCard ? null : 'zaloguj';
  if (status.kind === 'challenge') return 'wymaga weryfikacji';
  if (status.kind === 'ok' && status.guest && !inCard) return 'ceny bez logowania';
  if (status.kind === 'ok' && status.priceDoubt) return 'odczyt cen niepewny';
  return null;
}

/** Where a store stands in the list: results first, then still searching, nothing found, needing the user, never searched. */
function rank(status: StoreStatus | undefined): number {
  if (!status) return 4;
  if (status.kind === 'ok') return 0;
  const state = storeState(status);
  return state === 'busy' ? 1 : state === 'done' ? 2 : 3;
}

/** The stores in the order of the list: by rank, stores with results by the number of offers (most first), equals as given. */
export function sortStores<T extends { id: string }>(stores: T[], statuses: Map<string, StoreStatus>): T[] {
  const count = (s: T): number => {
    const status = statuses.get(s.id);
    return status?.kind === 'ok' ? status.count : 0;
  };
  return stores
    .map((store, index) => ({ store, index }))
    .sort((a, b) => rank(statuses.get(a.store.id)) - rank(statuses.get(b.store.id)) || count(b.store) - count(a.store) || a.index - b.index)
    .map((entry) => entry.store);
}

/** "N z M" for the header: how many of the stores searched and came back; a dash before the first search. */
export function answeredText(stores: { id: string }[], statuses: Map<string, StoreStatus>): string {
  if (statuses.size === 0) return '—';
  // Only a store that searched and came back (ok, empty) has answered; one that needs the user has not.
  const answered = stores.filter((s) => storeState(statuses.get(s.id)) === 'done').length;
  return `${answered} z ${stores.length}`;
}

export function renderStores(
  container: HTMLElement,
  stores: { id: string; name: string; userAdded?: boolean; supported?: boolean }[],
  statuses: Map<string, StoreStatus>,
  /** The store the results are narrowed to, or null. */
  activeFilter: string | null = null,
  /** Stores that have a row on the login card; the slip leaves their login to it. */
  inCard: ReadonlySet<string> = new Set(),
  favorites: ReadonlySet<string> = new Set(),
): void {
  const title = el('h2', 'stores-title', 'Twoje hurtownie');

  // One slip for everything that needs the user: a row per store, however many there are.
  const rows: HTMLElement[] = [];
  for (const store of stores) {
    const status = statuses.get(store.id);
    const notice = storeNotice(status, inCard.has(store.id));
    if (notice === null) continue;
    const box = el('div', 'notice');
    const open = el('button', 'store store-open', notice === 'zaloguj' ? 'Zaloguj' : 'Otwórz');
    open.type = 'button';
    open.dataset['storeId'] = store.id;
    open.setAttribute('aria-label', `${notice === 'zaloguj' ? 'Zaloguj' : 'Otwórz'}: ${store.name}`);
    box.append(el('strong', undefined, `${store.name}: ${notice}`), open);
    rows.push(box);
  }
  const notices = el('div', 'notices');
  notices.append(...rows);

  const list = el('ul', 'store-list');
  for (const store of sortStores(stores, statuses)) {
    const status = statuses.get(store.id);
    // The row itself narrows the results to the store; only a store with results has anything to narrow to.
    const button = el('button', 'store store-filter');
    button.type = 'button';
    button.dataset['storeId'] = store.id;
    button.dataset['state'] = storeState(status);
    if (status?.kind === 'ok') {
      button.setAttribute('aria-pressed', String(activeFilter === store.id));
      button.title = activeFilter === store.id ? 'Pokaż oferty wszystkich hurtowni' : 'Pokaż tylko oferty tej hurtowni';
    } else {
      // Not `disabled`: the row carries the store's status, and the keyboard must still reach it.
      button.setAttribute('aria-disabled', 'true');
    }
    const square = el('i', 'sq');
    square.setAttribute('aria-hidden', 'true');
    // The spaces keep the accessible name readable: "GSMOK własna ✓ 12".
    button.append(square, el('span', 'store-name', store.name));
    if (store.userAdded) button.append(' ', ownStoreMarker());
    if (status) button.append(' ', el('span', 'store-status', statusLabel(status, { supported: store.supported === true })));
    const open = el('button', 'store-open', 'otwórz');
    open.type = 'button';
    open.dataset['storeId'] = store.id;
    open.setAttribute('aria-label', `Otwórz okno: ${store.name}`);
    const favorite = el('button', 'store-favorite');
    favorite.type = 'button';
    favorite.dataset['storeId'] = store.id;
    favorite.setAttribute('aria-pressed', String(favorites.has(store.id)));
    favorite.setAttribute('aria-label', `Ulubiona: ${store.name}`);
    favorite.title = favorites.has(store.id) ? 'Usuń z ulubionych' : 'Dodaj do ulubionych — jej oferty wyróżnią się na liście';
    favorite.append(star());
    const item = el('li');
    item.append(favorite, button, open);
    list.append(item);
  }

  container.replaceChildren(title, ...(stores.length === 0 ? [el('p', 'stores-empty', 'Nie wybrano żadnej hurtowni')] : []), ...(rows.length > 0 ? [notices] : []), list);
}
