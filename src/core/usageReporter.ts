import { newPeriods, type PeriodKind, type Periods, periodsAt } from '../shared/periods';

export interface UsageReporterDeps {
  now(): Date;
  load(): Partial<Periods>;
  save(p: Periods): void;
  /** Resolves to true once the server confirmed the report. */
  send(kinds: PeriodKind[]): Promise<boolean>;
  /** Asked at every check, so switching the counter off works at once. */
  allowed(): boolean;
}

/** Reports each new day, week and month once; what was not confirmed is reported again at the next check. */
export function createUsageReporter(deps: UsageReporterDeps): { check(): Promise<void> } {
  let reported: Partial<Periods> | undefined;
  let running: Promise<void> | undefined;

  async function report(): Promise<void> {
    if (!deps.allowed()) return;
    reported ??= deps.load();
    const now = periodsAt(deps.now());
    const kinds = newPeriods(now, reported);
    if (kinds.length === 0 || !(await deps.send(kinds))) return;
    // Remembered here first: periods that cannot be saved must not be counted again in this session.
    reported = now;
    deps.save(now);
  }

  return {
    check() {
      running ??= report()
        .catch(() => undefined)
        .finally(() => (running = undefined));
      return running;
    },
  };
}
