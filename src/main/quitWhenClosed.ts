import type { Updates } from '../core/updates';

/**
 * Closing the main window ends the program, hidden search pages and store windows included, once a ready update is installed.
 * A shop page may block that quit (`beforeunload`); it is then asked again when the last window closes. Listening to
 * `window-all-closed` also keeps Electron from quitting by itself before the update is installed.
 */
export function quitWhenClosed(
  app: { on(event: 'window-all-closed', cb: () => void): unknown; quit(): void },
  mainWindow: { on(event: 'closed', cb: () => void): unknown },
  updates: Pick<Updates, 'finish'>,
): void {
  const quit = (): void => void updates.finish().then(() => app.quit());
  mainWindow.on('closed', quit);
  app.on('window-all-closed', quit);
}
