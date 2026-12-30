import { createHash, generateKeyPairSync, type KeyObject, sign } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppUpdater } from 'electron-updater';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signedText } from '../../src/core/updateSignature';
import { createUpdates, type UpdateSource } from '../../src/core/updates';
import { configureUpdater, noUpdates } from '../../src/main/updater';

type Event = Parameters<Parameters<UpdateSource['on']>[0]>[0];

class FakeUpdater extends EventEmitter {
  requestHeaders: unknown = null;
  autoDownload = false;
  autoInstallOnAppQuit = true;
  allowPrerelease = true;
  disableWebInstaller = false;
  quitAndInstall = vi.fn();
  checkForUpdates = vi.fn(async (): Promise<unknown> => null);
}

// Key pairs live only for this run.
const publisher = generateKeyPairSync('ed25519');
const stranger = generateKeyPairSync('ed25519');
const KEYS = [publisher.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')];
const sha512 = (content: string): string => createHash('sha512').update(content).digest('base64');
const signature = (content: string, version = '1.1.0', key: KeyObject = publisher.privateKey): string =>
  sign(null, signedText(version, sha512(content)), key).toString('base64');

function setup(keys: readonly string[] = KEYS) {
  const u = new FakeUpdater();
  const source = configureUpdater(u as unknown as AppUpdater, keys);
  const events: Event[] = [];
  source.on((e) => events.push(e));
  return { u, source, events };
}

describe('configureUpdater', () => {
  it('sends the same id from every installation, downloads by itself and never lets the library install on quit', () => {
    const { u } = setup();
    expect(u.requestHeaders).toEqual({ 'x-user-staging-id': '00000000-0000-0000-0000-000000000000' });
    expect([u.autoDownload, u.autoInstallOnAppQuit, u.allowPrerelease, u.disableWebInstaller]).toEqual([true, false, false, true]);
  });

  it('downloads nothing without a key to check it with, and says at once that it cannot be installed', () => {
    const { u, events } = setup([]);
    expect([u.autoDownload, u.autoInstallOnAppQuit]).toEqual([false, false]);
    u.emit('update-available', { version: '1.1.0' });
    expect(events).toEqual([{ type: 'unverified', version: '1.1.0' }]);
  });

  it('passes on what the updater says, with the version', () => {
    const { u, events } = setup();
    u.emit('update-available', { version: '1.1.0' });
    u.emit('update-not-available', { version: '1.0.0' });
    u.emit('error', new Error('offline'));
    expect(events).toEqual([{ type: 'available', version: '1.1.0' }, { type: 'none' }, { type: 'error' }]);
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

describe('the signature of a downloaded update', () => {
  let dir: string;
  let file: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'gsmradar-updater-'));
    file = join(dir, 'GSMRadar-Setup-1.1.0.exe');
    await writeFile(file, 'installer');
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** What electron-updater reports; its `sha512` comes from latest.yml, never from the file. */
  const info = (over: Record<string, unknown> = {}) => ({
    version: '1.1.0',
    downloadedFile: file,
    sha512: sha512('installer'),
    gsmradarSignature: signature('installer'),
    ...over,
  });

  async function downloaded(over: Record<string, unknown> = {}) {
    const all = setup();
    all.u.emit('update-downloaded', info(over));
    await vi.waitFor(() => expect(all.events).toHaveLength(1));
    return all;
  }

  it('makes the update ready when the publisher signed this file and version', async () => {
    const { events } = await downloaded();
    expect(events).toEqual([{ type: 'downloaded', version: '1.1.0' }]);
  });

  it.each<[string, () => Record<string, unknown>]>([
    ['no signature', () => ({ gsmradarSignature: undefined })],
    ['a signature that is not text', () => ({ gsmradarSignature: { a: 1 } })],
    ['a signature by another key', () => ({ gsmradarSignature: signature('installer', '1.1.0', stranger.privateKey) })],
    ['the signature of another version', () => ({ gsmradarSignature: signature('installer', '1.0.9') })],
    // latest.yml agrees with the signature, only the file does not.
    ['the signature of another file', () => ({ sha512: sha512('other'), gsmradarSignature: signature('other') })],
    ['a missing file', () => ({ downloadedFile: join(dir, 'missing.exe') })],
    ['no path', () => ({ downloadedFile: undefined })],
    ['a second package next to the installer, which the signature does not cover', () => ({ packages: { x64: { path: 'a.7z', sha512: 'a' } } })],
  ])('refuses %s, now and when asked to install', async (_name, over) => {
    const { u, source, events } = await downloaded(over());
    expect(events).toEqual([{ type: 'rejected', version: '1.1.0' }]);
    expect(await source.install(true)).toBe('rejected');
    expect(u.quitAndInstall).not.toHaveBeenCalled();
  });

  it.each([true, false])('installs silently and starts the program again only when asked to: %s', async (restart) => {
    const { u, source } = await downloaded();
    expect(await source.install(restart)).toBe('started');
    expect(u.quitAndInstall.mock.calls).toEqual([[true, restart]]);
  });

  it('does not install a file changed or removed after the download', async () => {
    const { u, source } = await downloaded();
    await writeFile(file, 'something else');
    expect(await source.install(false)).toBe('rejected');
    await rm(file);
    expect(await source.install(true)).toBe('rejected');
    expect(u.quitAndInstall).not.toHaveBeenCalled();
  });

  it('installs nothing before a download, nor once a newer version replaces the downloaded one', async () => {
    const early = setup();
    expect(await early.source.install(true)).toBe('failed');
    const { u, source } = await downloaded();
    u.emit('update-available', { version: '1.2.0' });
    expect(await source.install(true)).toBe('failed');
    expect([early.u, u].flatMap((x) => x.quitAndInstall.mock.calls)).toEqual([]);
  });

  it('says nothing of a download replaced while its file was being read', async () => {
    const { u, events } = setup();
    u.emit('update-downloaded', info());
    u.emit('update-available', { version: '1.2.0' });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(events).toEqual([{ type: 'available', version: '1.2.0' }]);
  });

  it('says so when the installer does not start', async () => {
    const reported = await downloaded();
    reported.u.quitAndInstall.mockImplementation(() => void reported.u.emit('error', new Error('spawn')));
    expect(await reported.source.install(true)).toBe('failed');
    const thrown = await downloaded();
    thrown.u.quitAndInstall.mockImplementation(() => {
      throw new Error('spawn');
    });
    expect(await thrown.source.install(true)).toBe('failed');
  });

  it('closes in order: the click starts the installer, the library quits, and closing starts no second one', async () => {
    const u = new FakeUpdater();
    const updates = createUpdates(configureUpdater(u as unknown as AppUpdater, KEYS), () => undefined);
    const order: string[] = [];
    // As in BaseUpdater: the installer starts at once, the program quits a moment later, which closes the window.
    u.quitAndInstall.mockImplementation(() => {
      order.push('installer');
      setImmediate(() => order.push('library quits'));
    });
    u.emit('update-downloaded', info());
    await vi.waitFor(() => expect(updates.state().kind).toBe('ready'));
    void updates.restart();
    await updates.finish();
    order.push('program quits');
    expect(order).toEqual(['installer', 'library quits', 'program quits']);
  });
});

describe('noUpdates', () => {
  it('finds nothing newer when the program is not installed', async () => {
    const source = noUpdates();
    const events: Event[] = [];
    source.on((e) => events.push(e));
    await source.check();
    expect(events).toEqual([{ type: 'none' }]);
    expect(await source.install(true)).toBe('failed');
  });
});
