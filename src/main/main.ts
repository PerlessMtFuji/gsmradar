import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';
import { runCapture } from './capture';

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

async function main(): Promise<void> {
  await app.whenReady();

  const captureAt = process.argv.indexOf('--capture');
  if (captureAt !== -1) {
    const [storeId, query, outFile] = process.argv.slice(captureAt + 1);
    if (!storeId || query === undefined || !outFile) {
      console.error('użycie: --capture <id-hurtowni|url> <fraza> <plik>');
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

  createMainWindow();
  app.on('window-all-closed', () => app.quit());
}

void main();
