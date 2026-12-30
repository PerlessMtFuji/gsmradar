import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { adapters } from '../adapters';
import { maskTokens } from '../core/maskTokens';
import { createElectronDriver } from './electronDriver';
import { RefusedError } from './navGuard';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Saves a store's results page to a file, for building adapters and their tests, without the tokens of this visit.
 * `storeId` is an adapter id, or an address without the scheme (`shop.pl/search?q=x`) for a
 * store that has no adapter yet. Electron refuses to start when a full URL is on its command line.
 */
export async function runCapture(storeId: string, query: string, outFile: string): Promise<void> {
  const adapter = adapters.find((a) => a.id === storeId);
  const homeUrl = `https://${storeId}`;
  const driver = createElectronDriver(adapter ?? { id: 'capture', name: storeId, homeUrl });
  try {
    if (adapter) {
      await driver.start(adapter.startSearch(query));
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        if (await driver.probe([adapter.selectors.results, ...(adapter.selectors.empty ? [adapter.selectors.empty] : [])])) break;
        await sleep(250);
      }
      await sleep(1000); // let late-rendering prices settle
    } else {
      await driver.start({ kind: 'url', url: homeUrl });
      await sleep(8000);
    }
    const movedTo = driver.refusedHost?.() ?? null;
    if (movedTo !== null) throw new RefusedError(movedTo);
    const { html, url } = await driver.snapshot();
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, maskTokens(html), 'utf8');
    console.log(`capture: ${url} -> ${outFile} (${html.length} znaków)`);
  } finally {
    driver.dispose();
  }
}
