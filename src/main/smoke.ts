import { BrowserWindow } from 'electron';
import { writeFileSync } from 'node:fs';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Developer check (`--smoke <fraza> <plik.png>`): types a query into the real main window,
 * waits for every store to finish, prints what the window shows and saves a screenshot.
 */
export async function runSmoke(win: BrowserWindow, query: string, screenshotFile: string): Promise<void> {
  const wc = win.webContents;
  if (wc.isLoading()) await new Promise<void>((resolve) => wc.once('did-finish-load', () => resolve()));
  await sleep(500);

  await wc.executeJavaScript(`(() => {
    const input = document.getElementById('query');
    input.value = ${JSON.stringify(query)};
    document.getElementById('search-form').requestSubmit();
  })()`);

  const read = (): Promise<{ chips: string[]; busy: boolean; rows: number; firstRows: string[]; note: string }> =>
    wc.executeJavaScript(`(() => {
      const text = (el) => (el.textContent || '').replace(/\\s+/g, ' ').trim();
      const chips = [...document.querySelectorAll('button.store')];
      return {
        chips: chips.map(text),
        busy: chips.some((c) => c.dataset.status === 'searching' || c.dataset.status === 'queued' || c.dataset.status === 'idle'),
        rows: document.querySelectorAll('tr.result').length,
        firstRows: [...document.querySelectorAll('tr.result')].slice(0, 8).map(text),
        note: text(document.querySelector('.hidden-note') || document.createElement('p')),
      };
    })()`);

  const deadline = Date.now() + 70000;
  let state = await read();
  while (state.busy && Date.now() < deadline) {
    await sleep(500);
    state = await read();
  }
  console.log(JSON.stringify(state, null, 2));

  // Clicking a result must open that product in the store's own window.
  await wc.executeJavaScript("document.querySelector('tr.result td.title')?.click()");
  await sleep(6000);
  const others = BrowserWindow.getAllWindows().filter((w) => w !== win && w.isVisible());
  console.log(JSON.stringify({ storeWindows: others.map((w) => ({ title: w.getTitle(), url: w.webContents.getURL() })) }, null, 2));
  writeFileSync(screenshotFile, (await wc.capturePage()).toPNG());

  await wc.executeJavaScript("document.getElementById('settings-toggle').click()");
  await sleep(300);
  console.log('settings panel:', await wc.executeJavaScript("(() => { const p = document.getElementById('settings'); return JSON.stringify({ hidden: p.hidden, fields: p.querySelectorAll('input').length, height: p.getBoundingClientRect().height }); })()"));
  writeFileSync(screenshotFile.replace(/.png$/, '-settings.png'), (await wc.capturePage()).toPNG());
}
