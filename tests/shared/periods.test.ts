import { describe, expect, it } from 'vitest';
import { newPeriods, PERIOD_KINDS, periodsAt } from '../../src/shared/periods';

describe('periodsAt', () => {
  it.each([
    ['2026-12-22T12:00:00Z', { day: '2026-12-22', week: '2026-W52', month: '2026-12' }],
    // Midnight in Poland, still the day before in UTC.
    ['2026-12-31T23:30:00Z', { day: '2027-01-01', week: '2026-W53', month: '2027-01' }],
    ['2027-01-03T22:59:00Z', { day: '2027-01-03', week: '2026-W53', month: '2027-01' }],
    ['2027-01-03T23:00:00Z', { day: '2027-01-04', week: '2027-W01', month: '2027-01' }],
    // Summer time: UTC+2.
    ['2027-06-30T22:00:00Z', { day: '2027-07-01', week: '2027-W26', month: '2027-07' }],
  ])('%s', (at, periods) => expect(periodsAt(new Date(at))).toEqual(periods));
});

describe('newPeriods', () => {
  const now = { day: '2026-12-22', week: '2026-W52', month: '2026-12' };
  it('first run reports every period, in a fixed order', () => {
    expect(PERIOD_KINDS).toEqual(['day', 'week', 'month']);
    expect(newPeriods(now, {})).toEqual(['day', 'week', 'month']);
  });
  it('same periods report nothing', () => expect(newPeriods(now, now)).toEqual([]));
  it('next day in the same week', () => expect(newPeriods(now, { ...now, day: '2026-12-21' })).toEqual(['day']));
  it('a clock that once ran ahead does not silence reports', () =>
    expect(newPeriods(now, { day: '2031-01-01', week: '2031-W01', month: '2031-01' })).toEqual(['day', 'week', 'month']));
});
