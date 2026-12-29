import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: {}, dialog: {}, shell: {}, Menu: {}, session: {}, BrowserWindow: class {} }));

const { answered, until } = await import('../../src/main/securityCheck');

const never = (): Promise<never> => new Promise(() => undefined);
let steps: string[];

beforeEach(() => {
  vi.useFakeTimers();
  steps = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((text) => (steps.push(String(text)), true));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** How `work` ended, once `ms` have passed; undefined while it goes on. */
async function after(ms: number, work: Promise<unknown>): Promise<string | undefined> {
  let end: string | undefined;
  work.then(
    (v) => (end = `ok ${String(v)}`),
    (e: Error) => (end = e.message),
  );
  await vi.advanceTimersByTimeAsync(ms);
  return end;
}

describe('until', () => {
  it('keeps its time also when no answer ever comes', async () => {
    expect(await after(10_000, until('cisza', never, 2000))).toBe('nie doczekano się: cisza');
  });

  it('asks again when one answer never comes', async () => {
    let polls = 0;
    expect(await after(3000, until('odpowiedź', () => (++polls === 1 ? never() : true)))).toBe('ok undefined');
    expect(polls).toBe(2);
  });

  it('takes an answer that comes late, so a slow page is not asked in vain', async () => {
    const slow = (): Promise<boolean> => new Promise((done) => setTimeout(() => done(true), 2500));
    expect(await after(4000, until('wolna strona', slow))).toBe('ok undefined');
  });

  it('fails at once when the question itself fails', async () => {
    expect(await after(50, until('błąd', () => Promise.reject(new Error('nie ma strony'))))).toBe('nie ma strony');
  });
});

describe('answered', () => {
  it('gives the answer, or says what it waited for', async () => {
    expect(await after(1, answered('tytuł', Promise.resolve('x')))).toBe('ok x');
    expect(await after(60_000, answered('tytuł', never()))).toBe('strona nie odpowiedziała: tytuł');
  });
});

it('tells where the scenario stands, each step once', async () => {
  await after(3000, until('pierwszy', () => Promise.race([answered('skrypt', never()), never()]), 500));
  await after(1, until('drugi', () => true));
  expect(steps).toEqual(['krok: pierwszy\n', 'krok: skrypt\n', 'krok: drugi\n']);
});
