import type { AppUpdater } from 'electron-updater';
import type { UpdateSource } from '../core/updates';

/** electron-updater sends a random id that stays with the installation; this one is the same for everybody. */
const SHARED_ID = '00000000-0000-0000-0000-000000000000';

/** Updates from GitHub Releases: downloaded in the background, installed when the program closes or on `install`. */
export function configureUpdater(u: AppUpdater): UpdateSource {
  u.requestHeaders = { 'x-user-staging-id': SHARED_ID };
  u.autoDownload = true;
  u.autoInstallOnAppQuit = true;
  u.allowPrerelease = false;
  u.disableWebInstaller = true;
  return {
    async check() {
      const result = await u.checkForUpdates();
      // A broken download is reported by the `error` event; its promise would only be an unhandled rejection.
      result?.downloadPromise?.catch(() => undefined);
    },
    install: () => u.quitAndInstall(true, true),
    on(cb) {
      u.on('update-available', ({ version }) => cb({ type: 'available', version }));
      u.on('update-downloaded', ({ version }) => cb({ type: 'downloaded', version }));
      u.on('update-not-available', () => cb({ type: 'none' }));
      u.on('error', () => cb({ type: 'error' }));
    },
  };
}

/** The source of a program run from the project: there is never anything newer. */
export function noUpdates(): UpdateSource {
  let tell: Parameters<UpdateSource['on']>[0] = () => undefined;
  return {
    async check() {
      tell({ type: 'none' });
    },
    install: () => undefined,
    on(cb) {
      tell = cb;
    },
  };
}
