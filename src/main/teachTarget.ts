/** How the store wizard is opened: for a new store, or to teach a store the user added again. */
export type TeachMode = { kind: 'new' } | { kind: 'reteach'; id: string };

/** The store a wizard in this mode belongs to from the start; a new store has none yet. */
export const teachTargetOf = (mode: TeachMode): string | undefined => (mode.kind === 'reteach' ? mode.id : undefined);

/** Whether the open wizard, on the page of store `target`, must close because the session of store `id` is being cleared. */
export const wizardIsFor = (target: string | undefined, id: string): boolean => target !== undefined && target === id;
