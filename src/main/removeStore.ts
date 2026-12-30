import type { StoreSource } from '../core/recipeStore';

export interface RemoveStoreDeps {
  /** The name of a store with a recipe (the user's or a supported one); undefined for built-in or unknown stores. */
  nameOf(id: string): string | undefined;
  source(id: string): StoreSource | undefined;
  /** Asks the user; true to go ahead. `confirmLabel` is the button that says yes. */
  confirm(question: string, confirmLabel: string): Promise<boolean>;
  cancelSearch(id: string): void;
  /** Closes every page of the store (hidden search, its own window, a wizard re-teaching it). */
  closeWindows(id: string): void;
  forgetStatus(id: string): void;
  remove(id: string): void;
  /** Takes the store out of the user's selection of stores to search. */
  dropFromEnabled(id: string): void;
  /** Stops the store's search, closes its pages and clears its session; false when that has to wait for the next start. */
  clearSession(id: string): Promise<boolean>;
  /** While the store is on its way off the list, no window of it may take the place of a closed one. */
  goingAway(id: string, going: boolean): void;
  tellNotCleared(): void;
  /** The list could not be saved, so the store is still on it. */
  tellNotRemoved(name: string): void;
}

/**
 * Removes the user's recipe of a store, after asking; built-in and supported stores have none to remove.
 * A store the user added goes entirely, its session first: were the program to end halfway, the store would still be on
 * the list. A supported store the user re-taught goes back to the supported version ("Przywrócić wersję wspieraną?"),
 * keeping its session and staying selected (or not) as it was.
 */
export async function removeStore(deps: RemoveStoreDeps, storeId: unknown): Promise<void> {
  if (typeof storeId !== 'string') return;
  const name = deps.nameOf(storeId);
  const source = deps.source(storeId);
  if (name === undefined || (source !== 'user' && source !== 'user-over-supported')) return;
  const restore = source === 'user-over-supported';
  const asked = restore
    ? await deps.confirm('Przywrócić wersję wspieraną?', 'Przywróć')
    : await deps.confirm(`Usunąć hurtownię ${name}? Zostaniesz z niej wylogowany w programie.`, 'Usuń');
  if (!asked) return;
  // It may have gone while the question was open or the session was being cleared (a second click on "Usuń").
  const gone = (): boolean => deps.nameOf(storeId) === undefined || deps.source(storeId) !== source;
  if (gone()) return;

  /** False, with the user told, when the list could not be saved. */
  const removed = (): boolean => {
    try {
      deps.remove(storeId);
      return true;
    } catch {
      deps.tellNotRemoved(name);
      return false;
    }
  };

  if (restore) {
    // The supported version takes over with the login the program already has.
    deps.cancelSearch(storeId);
    deps.closeWindows(storeId);
    deps.forgetStatus(storeId);
    removed();
    return;
  }
  deps.goingAway(storeId, true);
  try {
    const cleared = await deps.clearSession(storeId);
    if (gone()) return;
    deps.forgetStatus(storeId);
    if (removed()) deps.dropFromEnabled(storeId);
    if (!cleared) deps.tellNotCleared();
  } finally {
    deps.goingAway(storeId, false);
  }
}
