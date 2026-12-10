import type { StoreSource } from '../core/recipeStore';

export interface RemoveStoreDeps {
  /** The name of a store with a recipe; undefined for built-in or unknown stores. */
  nameOf(id: string): string | undefined;
  source(id: string): StoreSource | undefined;
  /** Asks the user; true to go ahead. `confirmLabel` is the button that says yes. */
  confirm(question: string, confirmLabel: string): Promise<boolean>;
  cancelSearch(id: string): void;
  /** Closes every page of the store (hidden search, its own window, a wizard re-teaching it); resolves once they are gone. */
  closeWindows(id: string): Promise<void>;
  forgetStatus(id: string): void;
  remove(id: string): void;
  dropFromDisabled(id: string): void;
  clearSession(id: string): Promise<void>;
}

/**
 * Removes a store the user added, after asking. Nothing of it stays alive or reachable: its search is stopped
 * and its pages closed before its session is cleared, so no page can write into the session again.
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
  // It may have gone while the question was open (a second click on "Usuń").
  if (deps.nameOf(storeId) === undefined || deps.source(storeId) !== source) return;

  deps.cancelSearch(storeId);
  await deps.closeWindows(storeId);
  deps.forgetStatus(storeId);
  deps.remove(storeId);
  // The supported version takes over with the login the program already has.
  if (restore) return;
  // Before clearing, which may fail: the settings must not keep a store that no longer exists.
  deps.dropFromDisabled(storeId);
  await deps.clearSession(storeId);
}
