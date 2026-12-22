import type { UpdateState } from '../shared/api';

export interface UpdateSource {
  /** Looks for a newer version and starts downloading one it finds; the outcome comes through `on`. */
  check(): Promise<void>;
  install(): void;
  on(cb: (e: { type: 'available' | 'downloaded'; version: string } | { type: 'none' | 'error' }) => void): void;
}

export interface Updates {
  state(): UpdateState;
  check(byUser: boolean): Promise<void>;
  restart(): void;
}

/** Follows the program's own update. Whoever asked gets an answer; a check in the background that finds nothing is silent. */
export function createUpdates(source: UpdateSource, emit: (s: UpdateState) => void): Updates {
  let state: UpdateState = { kind: 'idle' };
  /** A check, or the download it led to, is under way. */
  let busy = false;
  /** The user waits for the outcome of what is under way. */
  let asked = false;
  /** The installer was started; a second click must not start another. */
  let installing = false;

  function set(next: UpdateState): void {
    state = next;
    emit(next);
  }

  function failed(): void {
    // A ready update stays ready, and a check that already ended does not end twice.
    if (!busy) return;
    busy = false;
    if (asked) set({ kind: 'failed' });
    else if (state.kind === 'downloading') set({ kind: 'idle' });
  }

  source.on((e) => {
    if (state.kind === 'ready') {
      // The installer did not start: the user may try again.
      if (e.type === 'error') installing = false;
      return;
    }
    if (e.type === 'available') set({ kind: 'downloading', version: e.version });
    else if (e.type === 'downloaded') {
      busy = false;
      set({ kind: 'ready', version: e.version });
    } else if (e.type === 'error') failed();
    else if (busy) {
      busy = false;
      if (asked) set({ kind: 'current' });
    }
  });

  return {
    state: () => state,
    async check(byUser) {
      if (state.kind === 'ready') return;
      if (busy) {
        if (!byUser || asked) return;
        asked = true;
        if (state.kind !== 'downloading') set({ kind: 'checking' });
        return;
      }
      busy = true;
      asked = byUser;
      if (byUser) set({ kind: 'checking' });
      try {
        await source.check();
      } catch {
        failed();
      }
    },
    restart() {
      if (state.kind !== 'ready' || installing) return;
      installing = true;
      source.install();
    },
  };
}
