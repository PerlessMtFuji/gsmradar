import { app, BrowserWindow, ipcMain } from 'electron';
import { join } from 'node:path';
import { adapters } from '../adapters';
import { CHANNELS, type StoreInfo } from '../shared/api';
import type { Settings } from '../shared/types';
import { runCapture } from './capture';
import { createElectronDriver, parseHtml } from './electronDriver';
import { createSearchSession } from './searchSession';
import { loadLexicon, loadSettings, saveSettings } from './settings';
import { runSmoke } from './smoke';

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: 'Wycena Części',
    webPreferences: {
      preload: join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setMenuBarVisibility(false);
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void win.loadURL(devUrl);
  else void win.loadFile(join(__dirname, '../renderer/index.html'));
  return win;
}

function registerIpc(mainWindow: BrowserWindow): void {
  let settings = loadSettings();

  const session = createSearchSession({
    adapters,
    makeDriver: (storeId) => createElectronDriver(storeId),
    parse: parseHtml,
    getSettings: () => settings,
    emit: (update) => {
      if (!mainWindow.isDestroyed()) mainWindow.webContents.send(CHANNELS.storeUpdate, update);
    },
  });

  ipcMain.handle(CHANNELS.search, (_e, query: unknown) => {
    const q = typeof query === 'string' ? query.trim() : '';
    return q === '' ? 0 : session.search(q);
  });
  ipcMain.handle(CHANNELS.getStores, (): StoreInfo[] => adapters.map(({ id, name }) => ({ id, name })));
  ipcMain.handle(CHANNELS.getSettings, () => settings);
  ipcMain.handle(CHANNELS.setSettings, (_e, next: Settings) => (settings = saveSettings(next)));
  ipcMain.handle(CHANNELS.getLexicon, () => loadLexicon());
}

async function main(): Promise<void> {
  await app.whenReady();

  const captureAt = process.argv.indexOf('--capture');
  if (captureAt !== -1) {
    const [storeId, query, outFile] = process.argv.slice(captureAt + 1);
    if (!storeId || query === undefined || !outFile) {
      console.error('użycie: --capture <id-hurtowni|adres-bez-https> <fraza> <plik>');
      app.exit(2);
      return;
    }
    try {
      await runCapture(storeId, query, outFile);
      app.exit(0);
    } catch (e) {
      console.error(e);
      app.exit(1);
    }
    return;
  }

  const mainWindow = createMainWindow();
  registerIpc(mainWindow);

  const smokeAt = process.argv.indexOf('--smoke');
  if (smokeAt !== -1) {
    const [query, screenshot] = process.argv.slice(smokeAt + 1);
    await runSmoke(mainWindow, query ?? 'lcd iphone 13', screenshot ?? 'smoke.png');
    app.exit(0);
    return;
  }
  app.on('window-all-closed', () => app.quit());
}

void main();
