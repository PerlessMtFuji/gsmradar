import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { createUpdates, type Installed, type UpdateSource } from '../../src/core/updates';
import { quitWhenClosed } from '../../src/main/quitWhenClosed';

type Event = Parameters<Parameters<UpdateSource['on']>[0]>[0];

/** The program with its main window; `ready` = a downloaded update waits to be installed. */
function setup(ready: boolean) {
  const order: string[] = [];
  let fire = (_e: Event): void => undefined;
  let answer = (_how: Installed): void => undefined;
  const install = vi.fn(() => new Promise<Installed>((resolve) => (answer = resolve)));
  const updates = createUpdates({ check: async () => undefined, install, on: (cb) => void (fire = cb) }, () => undefined);
  if (ready) fire({ type: 'downloaded', version: '1.1.0' });
  const app = Object.assign(new EventEmitter(), { quit: vi.fn(() => void order.push('quit')) });
  const mainWindow = new EventEmitter();
  quitWhenClosed(app, mainWindow, updates);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    app,
    mainWindow,
    install,
    settle,
    installed: async (started: boolean) => {
      order.push(started ? 'installer' : 'refused');
      answer(started ? 'started' : 'failed');
      await settle();
    },
    order,
  };
}

describe('quitWhenClosed', () => {
  it('quits when the main window closes, whatever other windows are open', async () => {
    const { app, mainWindow, install, settle } = setup(false);
    expect(app.quit).not.toHaveBeenCalled();
    mainWindow.emit('closed');
    await settle();
    expect(app.quit).toHaveBeenCalledTimes(1);
    expect(install).not.toHaveBeenCalled();
  });

  it('asks to quit again once a window that blocked it closes too', async () => {
    const { app, mainWindow, settle } = setup(false);
    // A shop page with `beforeunload` cancels this first quit: the program goes on without its main window.
    mainWindow.emit('closed');
    await settle();
    app.quit.mockClear();
    app.emit('window-all-closed');
    await settle();
    expect(app.quit).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('tries to install once, also when the blocked quit is asked again (installer started: %s)', async (started) => {
    const { app, mainWindow, install, installed, settle, order } = setup(true);
    mainWindow.emit('closed');
    await settle();
    expect(app.quit).not.toHaveBeenCalled();
    await installed(started);
    app.emit('window-all-closed');
    await settle();
    expect(order).toEqual([started ? 'installer' : 'refused', 'quit', 'quit']);
    expect(install.mock.calls).toEqual([[false]]);
  });

  it('waits for the installer when the main window was the last one and both events come together', async () => {
    const { app, mainWindow, install, installed, settle, order } = setup(true);
    mainWindow.emit('closed');
    app.emit('window-all-closed');
    await settle();
    expect(app.quit).not.toHaveBeenCalled();
    await installed(true);
    expect(order[0]).toBe('installer');
    expect(app.quit).toHaveBeenCalled();
    expect(install).toHaveBeenCalledTimes(1);
  });
});
