// Shared with the counter's Worker (licznik/), so this file imports nothing.

export type PeriodKind = 'day' | 'week' | 'month';
export type Periods = Record<PeriodKind, string>;
export const PERIOD_KINDS: readonly PeriodKind[] = ['day', 'week', 'month'];

const DAY_MS = 86_400_000;
const polishDate = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit' });

/** The calendar day, ISO week and month in Poland at the given moment. */
export function periodsAt(now: Date): Periods {
  const parts = Object.fromEntries(polishDate.formatToParts(now).map((p) => [p.type, p.value]));
  const month = `${parts['year']}-${parts['month']}`;
  const day = `${month}-${parts['day']}`;
  // An ISO week belongs to the year of its Thursday. Counted on the bare date, so summer time plays no part.
  const date = new Date(`${day}T00:00:00Z`);
  const thursday = new Date(date.getTime() + (4 - (date.getUTCDay() || 7)) * DAY_MS);
  const year = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(year, 0, 1)) / DAY_MS / 7) + 1;
  return { day, week: `${year}-W${String(week).padStart(2, '0')}`, month };
}

/** The periods not reported yet. "Different", not "later": a clock that once ran ahead must not silence reports for years. */
export function newPeriods(now: Periods, reported: Partial<Periods>): PeriodKind[] {
  return PERIOD_KINDS.filter((kind) => now[kind] !== reported[kind]);
}
