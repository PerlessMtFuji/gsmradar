import type { UpdateState } from '../shared/api';

/** How long closing the program may wait for the installer to be checked and started. */
export const FINISH_TIMEOUT_MS = 15_000;

/** `rejected`: the file is not one the publisher signed; `failed`: there was nothing to start, or it did not start. */
export type Installed = 'started' | 'rejected' | 'failed';

export interface UpdateSource {
  /** Looks for a newer version and starts downloading one it finds; the outcome comes through `on`. */
  check(): Promise<void>;
  /**
   * Checks the downloaded file once more and starts its installer, which starts the program again when `restart`.
   */
  install(restart: boolean): Promise<Installed>;
  /**
   * `unverified` = there is a newer version, but this program has no key to check it with, so it must not install it;
   * `rejected` = it was downloaded and the publisher's signature is missing or wrong.
   */
  on(cb: (e: { type: 'available' | 'downloaded' | 'unverified' | 'rejected'; version: string } | { type: 'none' | 'error' }) => void): void;
}

export interface Updates {
  state(): UpdateState;
  check(byUser: boolean): Promise<void>;
  /** Installs a ready update and starts the program again. */
  restart(): Promise<void>;
  /** Installs a ready update, if there is one, before the program quits. Never rejects and never waits for long. */
  finish(): Promise<void>;
}

/** The release page of a version the user has to download alone; null when there is none or its number looks odd. */
export function releaseUrl(state: UpdateState): string | null {
  if (state.kind !== 'available' || !/^\d+\.\d+\.\d+$/.test(state.version)) return null;
  return `https://github.com/PerlessMtFuji/gsmradar/releases/tag/v${state.version}`;
}

/** Follows the program's own update. Whoever asked gets an answer; a check in the background that finds nothing is silent. */
export function createUpdates(source: UpdateSource, emit: (s: UpdateState) => void): Updates {
  let state: UpdateState = { kind: 'idle' };
  /** A check, or the download it led to, is under way. */
  let busy = false;
  /** The user waits for the outcome of what is under way. */
  let asked = false;
  /** The newest version the user was told to download alone, or warned of. Once there is one, no later check takes it back. */
  let offered: { kind: 'available' | 'rejected'; version: string } | null = null;
  /** The installer is being started, or was: a second click or closing the window must not start another. */
  let installing: Promise<void> | null = null;

  function set(next: UpdateState): void {
    state = next;
    emit(next);
  }

  function offer(next: NonNullable<typeof offered>): void {
    offered = next;
    if (state.kind !== next.kind || state.version !== next.version) set(next);
  }

  /** Ends a check, or its download, that brought nothing to install. */
  function end(answer: 'current' | 'failed'): void {
    // A check that already ended does not end twice.
    if (!busy) return;
    busy = false;
    if (offered !== null) offer(offered);
    else if (asked) set({ kind: answer });
    else if (state.kind === 'downloading') set({ kind: 'idle' });
  }

  /** A version already offered stays on screen while the program looks again. */
  function showChecking(): void {
    if (offered === null && state.kind !== 'downloading') set({ kind: 'checking' });
  }

  function install(restart: boolean): Promise<void> {
    if (installing) return installing;
    if (state.kind !== 'ready') return Promise.resolve();
    const { version } = state;
    return (installing = source
      .install(restart)
      .catch((): Installed => 'failed')
      .then((how) => {
        if (how === 'started') return;
        installing = null;
        offer({ kind: how === 'rejected' ? 'rejected' : 'available', version });
      }));
  }

  source.on((e) => {
    // A ready update stays ready until installing it fails.
    if (state.kind === 'ready') return;
    if (e.type === 'available') {
      busy = true;
      if (e.version === offered?.version) return;
      // After a warning, a version nobody has checked yet is not offered: it has to pass first.
      if (offered?.kind === 'available') offered = { kind: 'available', version: e.version };
      set({ kind: 'downloading', version: e.version });
    } else if (e.type === 'downloaded') {
      busy = false;
      set({ kind: 'ready', version: e.version });
    } else if (e.type === 'unverified' || e.type === 'rejected') {
      busy = false;
      offer({ kind: e.type === 'rejected' ? 'rejected' : 'available', version: e.version });
    } else end(e.type === 'error' ? 'failed' : 'current');
  });

  return {
    state: () => state,
    async check(byUser) {
      if (state.kind === 'ready') return;
      if (busy) {
        if (!byUser || asked) return;
        asked = true;
        showChecking();
        return;
      }
      busy = true;
      asked = byUser;
      if (byUser) showChecking();
      try {
        await source.check();
      } catch {
        end('failed');
      }
    },
    restart: () => install(true),
    async finish() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<void>((resolve) => (timer = setTimeout(resolve, FINISH_TIMEOUT_MS)));
      await Promise.race([install(false), timeout]);
      clearTimeout(timer);
    },
  };
}
