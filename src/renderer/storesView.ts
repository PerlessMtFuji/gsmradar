import { statusLabel } from '../core/runner';
import type { StoreStatus } from '../shared/types';
import { el, ownStoreMarker } from './view';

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
export function storeNotice(status: StoreStatus | undefined): string | null {
  if (!status) return null;
  if (status.kind === 'login') return 'zaloguj';
  if (status.kind === 'challenge') return 'wymaga weryfikacji';
  if (status.kind === 'ok' && status.guest) return 'ceny bez logowania';
  if (status.kind === 'ok' && status.priceDoubt) return 'odczyt cen niepewny';
  return null;
}

export function renderStores(
  container: HTMLElement,
  stores: { id: string; name: string; userAdded?: boolean; supported?: boolean }[],
  statuses: Map<string, StoreStatus>,
): void {
  const answered = stores.filter((s) => {
    const state = storeState(statuses.get(s.id));
    return state === 'done' || state === 'action';
  }).length;
  const title = el('h2', 'stores-title', 'Twoje hurtownie' + (statuses.size > 0 ? ` · ${answered} z ${stores.length} odpowiedziało` : ''));

  // One slip for everything that needs the user: a row per store, however many there are.
  const rows: HTMLElement[] = [];
  for (const store of stores) {
    const status = statuses.get(store.id);
    const notice = storeNotice(status);
    if (notice === null) continue;
    const box = el('div', 'notice');
    const open = el('button', 'store', notice === 'zaloguj' ? 'Zaloguj' : 'Otwórz');
    open.type = 'button';
    open.dataset['storeId'] = store.id;
    open.setAttribute('aria-label', `${notice === 'zaloguj' ? 'Zaloguj' : 'Otwórz'}: ${store.name}`);
    box.append(el('strong', undefined, `${store.name}: ${notice}`), open);
    rows.push(box);
  }
  const notices = el('div', 'notices');
  notices.append(...rows);

  const list = el('ul', 'store-list');
  for (const store of stores) {
    const status = statuses.get(store.id);
    const button = el('button', 'store');
    button.type = 'button';
    button.dataset['storeId'] = store.id;
    button.dataset['state'] = storeState(status);
    const square = el('i', 'sq');
    square.setAttribute('aria-hidden', 'true');
    // The spaces keep the accessible name readable: "GSMOK własna ✓ 12".
    button.append(square, el('span', 'store-name', store.name));
    if (store.userAdded) button.append(' ', ownStoreMarker());
    if (status) button.append(' ', el('span', 'store-status', statusLabel(status, { supported: store.supported === true })));
    // A store the slip above already speaks for; the narrow layout does not list it twice.
    const item = el('li', storeNotice(status) === null ? undefined : 'noticed');
    item.append(button);
    list.append(item);
  }

  container.replaceChildren(title, ...(stores.length === 0 ? [el('p', 'stores-empty', 'Nie wybrano żadnej hurtowni')] : []), ...(rows.length > 0 ? [notices] : []), list);
}
