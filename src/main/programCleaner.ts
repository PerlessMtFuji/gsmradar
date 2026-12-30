// The store cleaner on the program's own list, windows and sessions; the security check uses the same one.
import { app } from 'electron';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { dataFile, readJson, writeJson } from './settings';
import { createStoreCleaner, type StoreCleaner } from './storeCleaner';
import { closeStoreWindows, setStoreCleaner, wipeStoreSession } from './storeWindows';
import { closeTeachWindowFor } from './teachWindow';
import { stopThumbnails } from './thumbnails';

const PENDING = 'pending-clears.json';
/** The sessions of stores that are being added and are not saved yet. */
const RESERVED = 'wizard-sessions.json';
/** What the list says about a store whose search was running. */
const MSG_SEARCH_STOPPED = 'szukanie przerwane przez czyszczenie sesji';

/** Closes every page of a store: hidden searches, its own windows and the wizard on it. Resolves once they are gone. */
export async function closeStorePages(id: string): Promise<void> {
  await Promise.all([closeStoreWindows(id), closeTeachWindowFor(id)]);
}

function readIds(name: string): string[] {
  const saved = readJson(dataFile(name));
  return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : [];
}

/** Also tells the windows of the stores which sessions they must leave alone. */
export function createProgramCleaner(cancelSearch: (id: string, reason: string) => void): StoreCleaner {
  const cleaner = createStoreCleaner({
    readPending: () => readIds(PENDING),
    savePending: (ids) => writeJson(dataFile(PENDING), ids),
    readReserved: () => readIds(RESERVED),
    saveReserved: (ids) => writeJson(dataFile(RESERVED), ids),
    closeStore: (id) => {
      cancelSearch(id, MSG_SEARCH_STOPPED);
      stopThumbnails(id);
      return closeStorePages(id);
    },
    wipe: wipeStoreSession,
    // Files of a program that has just ended may stay locked for a moment.
    removeFolder: (id) =>
      rmSync(join(app.getPath('sessionData'), 'Partitions', `store-${id}`), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  });
  setStoreCleaner(cleaner);
  return cleaner;
}
