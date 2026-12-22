import { EventEmitter } from 'node:events';
import type { AppUpdater } from 'electron-updater';
import { describe, expect, it, vi } from 'vitest';
import type { UpdateSource } from '../../src/core/updates';
import { configureUpdater, noUpdates } from '../../src/main/updater';

type Event = Parameters<Parameters<UpdateSource['on']>[0]>[0];

class FakeUpdater extends EventEmitter {
  requestHeaders: unknown = null;
  autoDownload = false;
  autoInstallOnAppQuit = false;
  allowPrerelease = true;
  disableWebInstaller = false;
  quitAndInstall = vi.fn();
  checkForUpdates = vi.fn(async (): Promise<unknown> => null);
}

function setup() {
  const u = new FakeUpdater();
  const source = configureUpdater(u as unknown as AppUpdater);
  const events: Event[] = [];
  source.on((e) => events.push(e));
  return { u, source, events };
}

describe('configureUpdater', () => {
  it('sends the same id from every installation and never asks before downloading', () => {
    const { u } = setup();
    expect(u.requestHeaders).toEqual({ 'x-user-staging-id': '00000000-0000-0000-0000-000000000000' });
    expect([u.autoDownload, u.autoInstallOnAppQuit, u.allowPrerelease, u.disableWebInstaller]).toEqual([true, true, false, true]);
  });

  it('installs silently and starts the program again', () => {
    const { u, source } = setup();
    source.install();
    expect(u.quitAndInstall).toHaveBeenCalledWith(true, true);
  });

  it('passes on what the updater says, with the version', () => {
    const { u, events } = setup();
    u.emit('update-available', { version: '1.1.0' });
    u.emit('update-downloaded', { version: '1.1.0' });
    u.emit('update-not-available', { version: '1.0.0' });
    u.emit('error', new Error('offline'));
    expect(events).toEqual([
      { type: 'available', version: '1.1.0' },
      { type: 'downloaded', version: '1.1.0' },
      { type: 'none' },
      { type: 'error' },
    ]);
  });

  it('leaves no unhandled rejection behind a broken download, which the error event already reports', async () => {
    const { u, source } = setup();
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    u.checkForUpdates.mockImplementation(async () => ({ downloadPromise: Promise.reject(new Error('przerwane')) }));
    await source.check();
    await new Promise((resolve) => setTimeout(resolve, 10));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('passes on a check that failed', async () => {
    const { u, source } = setup();
    u.checkForUpdates.mockRejectedValue(new Error('offline'));
    await expect(source.check()).rejects.toThrow('offline');
  });
});

describe('noUpdates', () => {
  it('finds nothing newer when the program is not installed', async () => {
    const source = noUpdates();
    const events: Event[] = [];
    source.on((e) => events.push(e));
    await source.check();
    expect(events).toEqual([{ type: 'none' }]);
  });
});
