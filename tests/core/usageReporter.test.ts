import { describe, expect, it, vi } from 'vitest';
import { createUsageReporter } from '../../src/core/usageReporter';
import type { PeriodKind, Periods } from '../../src/shared/periods';

const PERIODS: Periods = { day: '2026-12-22', week: '2026-W52', month: '2026-12' };

function setup() {
  const world = { now: new Date('2026-12-22T12:00:00Z'), stored: {} as Partial<Periods>, allowed: true };
  const send = vi.fn(async (_kinds: PeriodKind[]): Promise<boolean> => true);
  const save = vi.fn((p: Periods): void => {
    world.stored = p;
  });
  const reporter = createUsageReporter({ now: () => world.now, load: () => world.stored, save, send, allowed: () => world.allowed });
  return { world, send, save, reporter };
}

describe('createUsageReporter', () => {
  it('reports every period on the first run, then remembers them', async () => {
    const { send, save, reporter } = setup();
    await reporter.check();
    expect(send.mock.calls).toEqual([[['day', 'week', 'month']]]);
    expect(save.mock.calls).toEqual([[PERIODS]]);
    await reporter.check();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('sends nothing for periods reported before this start', async () => {
    const { world, send, reporter } = setup();
    world.stored = PERIODS;
    await reporter.check();
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['is not confirmed', async () => false],
    ['throws', async () => Promise.reject(new Error('offline'))],
  ])('tries the same again when sending %s', async (_n, outcome) => {
    const { send, save, reporter } = setup();
    send.mockImplementationOnce(outcome);
    await expect(reporter.check()).resolves.toBeUndefined();
    expect(save).not.toHaveBeenCalled();
    await reporter.check();
    expect(send.mock.calls).toEqual([[['day', 'week', 'month']], [['day', 'week', 'month']]]);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('neither sends nor remembers while not allowed', async () => {
    const { world, send, save, reporter } = setup();
    world.allowed = false;
    await reporter.check();
    expect(send).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('stops as soon as the user switches it off', async () => {
    const { world, send, reporter } = setup();
    await reporter.check();
    world.allowed = false;
    world.now = new Date('2026-12-23T12:00:00Z');
    await reporter.check();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('counts once when two checks overlap', async () => {
    const { send, reporter } = setup();
    let confirm = (_ok: boolean): void => undefined;
    send.mockImplementationOnce(() => new Promise<boolean>((resolve) => (confirm = resolve)));
    const both = [reporter.check(), reporter.check()];
    confirm(true);
    await Promise.all(both);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('reports a new day without a restart', async () => {
    const { world, send, reporter } = setup();
    await reporter.check();
    world.now = new Date('2026-12-23T12:00:00Z');
    await reporter.check();
    expect(send.mock.calls[1]).toEqual([['day']]);
  });

  it('does not report the same periods again in this session when they cannot be saved', async () => {
    const { send, save, reporter } = setup();
    save.mockImplementation(() => {
      throw new Error('disk full');
    });
    await expect(reporter.check()).resolves.toBeUndefined();
    await reporter.check();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
