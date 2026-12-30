import type { AppUpdater, UpdateDownloadedEvent } from 'electron-updater';
import { fileSha512, signatureValid } from '../core/updateSignature';
import type { Installed, UpdateSource } from '../core/updates';

/** electron-updater sends a random id that stays with the installation; this one is the same for everybody. */
const SHARED_ID = '00000000-0000-0000-0000-000000000000';

/** What the library reports of a download; it passes the unknown fields of latest.yml on as they are. */
type Downloaded = UpdateDownloadedEvent & { gsmradarSignature?: unknown; packages?: unknown };

/** Whether the publisher signed this version and the file as it is on the disk now. False in any doubt. */
async function verified(d: Downloaded, keys: readonly string[]): Promise<boolean> {
  // The library would hand such a package to the installer, and the signature does not cover it.
  if (d.packages != null) return false;
  try {
    const sha512 = await fileSha512(d.downloadedFile);
    return signatureValid({ version: d.version, sha512, signature: d.gsmradarSignature }, keys);
  } catch {
    return false;
  }
}

/**
 * Updates from GitHub Releases: downloaded in the background, installed on `install` and only when signed with one of `keys`.
 * With no keys nothing is even downloaded.
 */
export function configureUpdater(u: AppUpdater, keys: readonly string[]): UpdateSource {
  u.requestHeaders = { 'x-user-staging-id': SHARED_ID };
  u.autoDownload = keys.length > 0;
  // On quit the library would install without asking us, so whatever the signature.
  u.autoInstallOnAppQuit = false;
  u.allowPrerelease = false;
  u.disableWebInstaller = true;
  /** The last download: the file the library would run. */
  let downloaded: Downloaded | null = null;
  return {
    async check() {
      const result = await u.checkForUpdates();
      // A broken download is reported by the `error` event; its promise would only be an unhandled rejection.
      result?.downloadPromise?.catch(() => undefined);
    },
    async install(restart) {
      const checked = downloaded;
      if (!checked) return 'failed';
      const ok = await verified(checked, keys);
      if (checked !== downloaded) return 'failed';
      if (!ok) return 'rejected';
      let started: Installed = 'started';
      const failed = (): void => void (started = 'failed');
      u.on('error', failed);
      try {
        u.quitAndInstall(true, restart);
        // The library reports a failed start by `error`, and quits the program in its own setImmediate: let it go first.
        await new Promise((resolve) => setImmediate(resolve));
        return started;
      } catch {
        return 'failed';
      } finally {
        u.off('error', failed);
      }
    },
    on(cb) {
      u.on('update-available', ({ version }) => {
        downloaded = null;
        cb({ type: keys.length > 0 ? 'available' : 'unverified', version });
      });
      u.on('update-downloaded', async (info: Downloaded) => {
        downloaded = info;
        const ok = await verified(info, keys);
        // A newer version found meanwhile speaks for itself.
        if (info === downloaded) cb({ type: ok ? 'downloaded' : 'rejected', version: info.version });
      });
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
    install: async () => 'failed',
    on(cb) {
      tell = cb;
    },
  };
}
