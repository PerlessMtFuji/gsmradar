import { describe, expect, it, vi } from 'vitest';
import { createUpdates, type UpdateSource } from '../../src/core/updates';
import type { UpdateState } from '../../src/shared/api';

type Event = Parameters<Parameters<UpdateSource['on']>[0]>[0];

function setup() {
  let fire = (_e: Event): void => undefined;
  const source = {
    check: vi.fn(async (): Promise<void> => undefined),
    install: vi.fn(),
    on: (cb: (e: Event) => void) => void (fire = cb),
  };
  const seen: UpdateState[] = [];
  const updates = createUpdates(source, (s) => seen.push(s));
  return { source, seen, updates, fire: (e: Event) => fire(e) };
}

describe('createUpdates', () => {
  it('answers the user who asked: checking, then the newest version', async () => {
    const { updates, seen, fire } = setup();
    await updates.check(true);
    fire({ type: 'none' });
    expect(seen).toEqual([{ kind: 'checking' }, { kind: 'current' }]);
    expect(updates.state()).toEqual({ kind: 'current' });
  });

  it('tells the user when checking failed', async () => {
    const { updates, seen, fire } = setup();
    await updates.check(true);
    fire({ type: 'error' });
    expect(seen).toEqual([{ kind: 'checking' }, { kind: 'failed' }]);
  });

  it('tells the user once when the check is rejected as well', async () => {
    const { updates, source, seen, fire } = setup();
    source.check.mockImplementationOnce(async () => {
      fire({ type: 'error' });
      throw new Error('offline');
    });
    await expect(updates.check(true)).resolves.toBeUndefined();
    expect(seen).toEqual([{ kind: 'checking' }, { kind: 'failed' }]);
    source.check.mockRejectedValueOnce(new Error('offline'));
    await updates.check(true);
    expect(seen.slice(2)).toEqual([{ kind: 'checking' }, { kind: 'failed' }]);
  });

  it.each(['none', 'error'] as const)('stays silent in the background on %s', async (type) => {
    const { updates, seen, fire } = setup();
    await updates.check(false);
    fire({ type });
    expect(seen).toEqual([]);
    expect(updates.state()).toEqual({ kind: 'idle' });
  });

  it('stays silent when a background check is rejected', async () => {
    const { updates, source, seen } = setup();
    source.check.mockRejectedValueOnce(new Error('offline'));
    await expect(updates.check(false)).resolves.toBeUndefined();
    expect(seen).toEqual([]);
  });

  it.each([true, false])('shows the download and the ready version (by the user: %s)', async (byUser) => {
    const { updates, seen, fire } = setup();
    await updates.check(byUser);
    fire({ type: 'available', version: '1.1.0' });
    fire({ type: 'downloaded', version: '1.1.0' });
    expect(seen.slice(-2)).toEqual([
      { kind: 'downloading', version: '1.1.0' },
      { kind: 'ready', version: '1.1.0' },
    ]);
  });

  it.each([
    [false, 'idle'],
    [true, 'failed'],
  ])('ends a broken download started by the user: %s as %s, and may check again', async (byUser, kind) => {
    const { updates, source, fire } = setup();
    await updates.check(byUser);
    fire({ type: 'available', version: '1.1.0' });
    fire({ type: 'error' });
    expect(updates.state()).toEqual({ kind });
    await updates.check(false);
    expect(source.check).toHaveBeenCalledTimes(2);
  });

  it('answers a click made while a background check runs, without checking twice', async () => {
    const { updates, source, seen, fire } = setup();
    await updates.check(false);
    await updates.check(true);
    expect(source.check).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([{ kind: 'checking' }]);
    fire({ type: 'none' });
    expect(updates.state()).toEqual({ kind: 'current' });
  });

  it('does not start another check while downloading', async () => {
    const { updates, source, fire } = setup();
    await updates.check(false);
    fire({ type: 'available', version: '1.1.0' });
    await updates.check(true);
    expect(source.check).toHaveBeenCalledTimes(1);
    expect(updates.state()).toEqual({ kind: 'downloading', version: '1.1.0' });
  });

  it('keeps a ready update whatever comes later', async () => {
    const { updates, source, seen, fire } = setup();
    await updates.check(false);
    fire({ type: 'available', version: '1.1.0' });
    fire({ type: 'downloaded', version: '1.1.0' });
    const shown = seen.length;
    await updates.check(true);
    fire({ type: 'error' });
    expect(source.check).toHaveBeenCalledTimes(1);
    expect(seen).toHaveLength(shown);
    expect(updates.state()).toEqual({ kind: 'ready', version: '1.1.0' });
  });

  it('installs only a ready update', async () => {
    const { updates, source, fire } = setup();
    updates.restart();
    await updates.check(false);
    fire({ type: 'available', version: '1.1.0' });
    updates.restart();
    expect(source.install).not.toHaveBeenCalled();
    fire({ type: 'downloaded', version: '1.1.0' });
    updates.restart();
    expect(source.install).toHaveBeenCalledTimes(1);
  });

  it('starts one installer on a double click, and another only after the first failed', async () => {
    const { updates, source, fire } = setup();
    fire({ type: 'downloaded', version: '1.1.0' });
    updates.restart();
    updates.restart();
    expect(source.install).toHaveBeenCalledTimes(1);
    fire({ type: 'error' });
    updates.restart();
    expect(source.install).toHaveBeenCalledTimes(2);
  });
});
