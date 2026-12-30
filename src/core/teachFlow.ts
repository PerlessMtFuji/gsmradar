// The store-teaching wizard's flow as a pure reducer: (state, event) -> { state, effects }.
// A controller runs the effects against the store page and answers with events; the panel renders the state.
import type { Currency, VatMode } from '../shared/types';
import type { RunProblem } from './teachChecks';

export type TeachStep =
  | 'address' | 'login' | 'search' | 'point-search' | 'search-sent' | 'confirm' | 'whats-wrong' | 'pick'
  | 'vat' | 'currency' | 'phrase2' | 'checking' | 'summary' | 'failed' | 'done';
export type FixTarget = 'title' | 'price' | 'availability' | 'cards' | 'wrong-results';
/** What the user points at for the first search. */
export type SearchPart = 'field' | 'button';
export interface Reading {
  count: number;
  title: string;
  priceText: string;
  stock: boolean | null;
  hasAvailability: boolean;
  /** Set when availability is a badge only unavailable products carry: how many of the products have it. */
  markedOut?: number;
}
/** Products read in the first and the second trial, and the VAT choice. */
export interface TeachSummary { run1: number; run2: number; vatMode: VatMode }
export interface TeachState {
  step: TeachStep;
  stepNo: number;                       // 1..7 for "Krok N z 7"
  reteach: boolean;
  run: 1 | 2;                           // which trial is being confirmed
  rounds: number;                       // correction rounds, at most 3
  host?: string;                        // host of the store being taught, as shown to the user
  name?: string;                        // store name, proposed by the controller, editable by the user
  firstPhrase?: string;                 // the first trial's phrase, once given; never saved
  searchPart?: SearchPart;              // what 'point-search' waits for
  searchMisses?: number;                // clicks in a row that gave no such part
  phrase?: string;                      // the second trial's phrase, once given
  recheck?: boolean;                    // a fix was made during run 2: both trials must be confirmed again
  reading?: Reading;
  proposal?: boolean;                   // the reading shown is an automatic next-proposal: rejecting it is free
  pickTarget?: FixTarget;
  away?: string;                        // host of the page shown while a click is waited for and it is not the store's
  ask?: { amountText: string; labelled: 'netto' | 'brutto' | null; needCurrency: boolean };
  loginAnswer?: 'logged-in' | 'none';   // 'none' -> the controller skips the login check
  notes: string[];
  summary?: TeachSummary;               // what the summary shows besides the notes, once the checks passed
  message?: string;                    // error or request shown to the user
  busy: boolean;
  challenge: boolean;
}
export type TeachEvent =
  | { type: 'address'; text: string } | { type: 'loaded'; ok: boolean; refused?: string; alreadyKnown?: boolean; name?: string; host?: string }
  | { type: 'name'; text: string }
  | { type: 'logged-in' } | { type: 'no-login' }
  | { type: 'phrase1'; text: string }
  /** Whether the click gave the part asked for; `ok` comes once the search has been sent with it. */
  | { type: 'search-pointed'; ok: boolean }
  | { type: 'results-visible' } | { type: 'nothing-happened' }
  | { type: 'read'; reading: Reading | null; problem?: RunProblem | 'no-results' | 'login'; ask?: TeachState['ask'] }
  | { type: 'save-diagnostics' }
  | { type: 'yes' } | { type: 'no' } | { type: 'fix'; target: FixTarget } | { type: 'no-availability' }
  | { type: 'vat'; mode: VatMode } | { type: 'currency'; currency: Currency }
  | { type: 'phrase2'; text: string }
  | { type: 'checked'; notes: string[]; failed?: true; summary?: TeachSummary }
  /** While a click is waited for: the host of the page shown when it is not the store's, null once the store is back. */
  | { type: 'away'; host: string | null }
  /** The user's click gave nothing usable; `target` switches what to point at next. */
  | { type: 'pick-missed'; target?: FixTarget }
  /** How the save asked for ended: `refused` = the list does not take this store, `error` = it could not be written. */
  | { type: 'saved'; outcome: 'ok' | 'refused' | 'error' }
  | { type: 'save' } | { type: 'cancel' } | { type: 'closed' } | { type: 'challenge'; on: boolean };
export type TeachEffect =
  | { do: 'load'; url: string } | { do: 'point-search'; part: SearchPart } | { do: 'guess' }
  | { do: 'next-proposal'; target: FixTarget } | { do: 'pick'; target: FixTarget }
  | { do: 'drop-availability' } | { do: 'set-vat'; mode: VatMode } | { do: 'set-currency'; currency: Currency }
  | { do: 'search'; run: 1 | 2; query?: string } | { do: 'run-checks' }
  | { do: 'save' } | { do: 'discard' } | { do: 'save-diagnostics' };

export const MAX_ROUNDS = 3;
/** After this many clicks in a row that miss, the wizard asks for the phrase again: the field may be hidden. */
const MAX_SEARCH_MISSES = 3;
const MIN_PHRASE = 2;

export const MSG_NOT_HTTPS = 'Ta hurtownia nie ma bezpiecznego połączenia (https). Nie mogę jej dodać.';
export const MSG_NOT_ADDRESS = 'To nie wygląda na adres hurtowni.';
export const MSG_ALREADY_KNOWN = 'Ta hurtownia już jest na liście.';
/** The address would get the same id as the store `name`. */
export const takenMessage = (name: string): string =>
  `Ten adres jest zbyt podobny do adresu hurtowni ${name}, która już jest na liście. Program by je pomylił, więc nie mogę go dodać.`;
export const MSG_SAVE_FAILED = 'Nie udało się zapisać hurtowni. Sprawdź, czy na dysku jest wolne miejsce, i spróbuj jeszcze raz.';
export const MSG_LOAD_FAILED = 'Nie udało się otworzyć tej strony. Sprawdź adres i spróbuj jeszcze raz.';
export const MSG_POPULAR_PHRASE = 'Na liście jest mniej niż 3 produkty. Wpisz inną, popularniejszą część, np. baterię.';
export const MSG_NO_RESULTS_SEARCH = 'Nie widzę listy wyników. Wpisz inną część, np. baterię.';
export const MSG_LOGIN_AGAIN = 'Hurtownia prosi o ponowne zalogowanie. Zaloguj się po lewej i spróbuj jeszcze raz.';
export const MSG_OTHER_PART = 'Nie znalazłem tej części. Wpisz inną część, którą ta hurtownia ma.';
export const MSG_EMPTY_PHRASE = 'Wpisz nazwę części.';
export const MSG_FAILED = 'Nie umiem odczytać tej hurtowni.';
export const MSG_DIAGNOSTICS_WARNING =
  'Plik opisuje budowę strony. Teksty i liczby są zamaskowane, ale obejrzyj go przed wysłaniem.';
export const MSG_CHALLENGE = 'Hurtownia prosi o weryfikację — rozwiąż ją po lewej';
export const MSG_PICK_AGAIN = 'To nie pasuje. Kliknij jeszcze raz w to samo miejsce w pierwszym produkcie.';
/** After a click that was not the search field or its button. */
export const MSG_POINT_AGAIN = 'To nie pasuje. Kliknij jeszcze raz.';
/** After the last of the clicks that were no such part. */
export const MSG_POINT_FAILED: Record<SearchPart, string> = {
  field: 'Nie udało się wskazać pola. Wpisz część jeszcze raz i kliknij samo pole wyszukiwania.',
  button: 'Nie udało się wskazać pola. Wpisz część jeszcze raz i kliknij sam przycisk szukania.',
};
/** After the product list was pointed right, but its prices are not read. */
export const MSG_PICK_PRICE = 'Listę produktów mam. Teraz kliknij po lewej cenę pierwszego produktu.';
/** After a name or availability was pointed right, but the prices are not read. */
export const MSG_PICK_PRICE_TOO = 'Zapamiętałem. Teraz kliknij po lewej cenę pierwszego produktu.';
/** The page on the left is not the store's, so a click on it is no answer. */
export const awayMessage = (host: string, reteach: boolean): string =>
  `Po lewej jest strona ${host}. Wróć na stronę hurtowni. Jeśli hurtownia zmieniła adres, ${
    reteach ? 'usuń ją i dodaj od nowa' : 'zamknij to okno i dodaj ją od nowa'
  }.`;

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const TLD = /\.[a-z][a-z0-9-]*[a-z0-9]$/;

/** Turns what the user pasted into the store's https start page, or a message saying why it can't be used. */
export function normalizeAddress(text: string): { url: string } | { error: string } {
  const raw = text.trim();
  if (!raw) return { error: MSG_NOT_ADDRESS };
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(raw)?.[1]?.toLowerCase();
  if (scheme === 'http') return { error: MSG_NOT_HTTPS };
  if (scheme !== undefined && scheme !== 'https') return { error: MSG_NOT_ADDRESS };
  let u: URL;
  try {
    u = new URL(scheme ? raw : `https://${raw}`);
  } catch {
    return { error: MSG_NOT_ADDRESS };
  }
  const host = u.hostname;
  if (host.startsWith('[') || IPV4.test(host) || !TLD.test(host) || host.split('.').some((l) => !l)) {
    return { error: MSG_NOT_ADDRESS };
  }
  return { url: `https://${u.host}/` };
}

/** `homeUrl`: the store being taught again. */
export function initialTeachState(mode: 'new' | 'reteach', homeUrl?: string): TeachState {
  const reteach = mode === 'reteach';
  return {
    step: reteach ? 'login' : 'address',
    stepNo: reteach ? 2 : 1,
    reteach,
    run: 1,
    rounds: 0,
    ...(homeUrl === undefined ? {} : { host: new URL(homeUrl).host }),
    notes: [],
    busy: false,
    challenge: false,
  };
}

type Result = { state: TeachState; effects: TeachEffect[] };

/** "Krok N z 7": failed and done keep the last number. */
function stepNumber(s: TeachState, previous: number): number {
  switch (s.step) {
    case 'address': return 1;
    case 'login': return 2;
    case 'search': case 'point-search': case 'search-sent': return 3;
    case 'confirm': case 'whats-wrong': case 'pick': return s.run === 1 ? 4 : 6;
    case 'vat': case 'currency': return 5;
    case 'phrase2': return 6;
    case 'checking': case 'summary': return 7;
    case 'failed': case 'done': return previous;
  }
}

const awaitsClick = (s: TeachState): boolean => s.step === 'pick' || s.step === 'point-search';

/** A handled event: the message is cleared unless the patch sets one, and the step number follows the step. */
function to(s: TeachState, patch: Partial<TeachState>, effects: TeachEffect[] = []): Result {
  const next: TeachState = { ...s, message: undefined, ...patch };
  if (next.message === undefined) delete next.message;
  // A new or cleared reading is not an automatic proposal unless the patch says so.
  if ('reading' in patch && !patch.proposal) delete next.proposal;
  if (!awaitsClick(next)) delete next.away;
  next.stepNo = stepNumber(next, s.stepNo);
  return { state: next, effects };
}

const ignore = (s: TeachState): Result => ({ state: s, effects: [] });

/** Events the user makes on the panel; they wait while the controller is busy. */
const USER_ANSWERS = new Set<TeachEvent['type']>([
  'address', 'logged-in', 'no-login', 'phrase1', 'results-visible', 'nothing-happened',
  'yes', 'no', 'fix', 'no-availability', 'vat', 'currency', 'phrase2', 'save',
]);

/** Events the controller sends in answer to an effect. */
const CONTROLLER_ANSWERS = new Set<TeachEvent['type']>(['loaded', 'search-pointed', 'read', 'checked', 'pick-missed', 'away', 'saved']);

export function teachReduce(s: TeachState, e: TeachEvent): Result {
  if (s.step === 'done') return ignore(s);
  if (e.type === 'cancel' || e.type === 'closed') {
    return to(s, { step: 'done', busy: false, challenge: false }, [{ do: 'discard' }]);
  }
  if (e.type === 'challenge') return to(s, { challenge: e.on, message: s.message });
  if (e.type === 'name') {
    const name = e.text.trim();
    return name ? to(s, { name, message: s.message }) : ignore(s);
  }
  // During a verification only the user waits; the controller's answers still land, or the wizard would stay busy.
  if (s.challenge && !CONTROLLER_ANSWERS.has(e.type)) return ignore(s);
  // While pointing at availability the user may still say it isn't shown on the list.
  const pickingAvailability = s.step === 'pick' && s.pickTarget === 'availability' && e.type === 'no-availability';
  if (s.busy && USER_ANSWERS.has(e.type) && !pickingAvailability) return ignore(s);

  switch (e.type) {
    case 'address': {
      if (s.step !== 'address') return ignore(s);
      const a = normalizeAddress(e.text);
      if ('error' in a) return to(s, { message: a.error });
      return to(s, { busy: true }, [{ do: 'load', url: a.url }]);
    }
    case 'loaded': {
      if (s.step !== 'address' || !s.busy) return ignore(s);
      if (!e.ok) return to(s, { busy: false, message: e.refused ?? MSG_LOAD_FAILED });
      if (e.alreadyKnown) return to(s, { busy: false, message: MSG_ALREADY_KNOWN });
      const name = e.name?.trim();
      return to(s, { step: 'login', busy: false, ...(name ? { name } : {}), ...(e.host ? { host: e.host } : {}) });
    }
    case 'logged-in':
    case 'no-login': {
      if (s.step !== 'login') return ignore(s);
      return to(s, { step: 'search', loginAnswer: e.type === 'logged-in' ? 'logged-in' : 'none' });
    }
    case 'phrase1': {
      if (s.step !== 'search') return ignore(s);
      const firstPhrase = e.text.trim();
      if (firstPhrase.length < MIN_PHRASE) return to(s, { message: MSG_EMPTY_PHRASE });
      return pointSearch(s, 'field', { firstPhrase });
    }
    case 'search-pointed': {
      if (s.step !== 'point-search') return ignore(s);
      if (e.ok) return to(s, { step: 'search-sent', busy: false });
      const searchMisses = (s.searchMisses ?? 0) + 1;
      const part = s.searchPart ?? 'field';
      if (searchMisses >= MAX_SEARCH_MISSES) return to(s, { step: 'search', busy: false, message: MSG_POINT_FAILED[part] });
      return pointSearch(s, part, { searchMisses, message: MSG_POINT_AGAIN });
    }
    case 'nothing-happened': {
      if (s.step !== 'search-sent') return ignore(s);
      return pointSearch(s, 'button');
    }
    case 'results-visible': {
      if (s.step !== 'search-sent') return ignore(s);
      return to(s, { busy: true }, [{ do: 'guess' }]);
    }
    case 'read':
      return onRead(s, e);
    case 'yes':
      return onYes(s);
    case 'no': {
      if (s.step !== 'confirm') return ignore(s);
      // Rejecting an automatic proposal is free: the wizard fails only after pointing by click fails too.
      const rounds = s.proposal ? s.rounds : s.rounds + 1;
      if (rounds > MAX_ROUNDS) return to(s, { step: 'failed', rounds, message: MSG_FAILED });
      return to(s, { step: 'whats-wrong', rounds });
    }
    case 'fix': {
      if (s.step !== 'whats-wrong') return ignore(s);
      if (e.target === 'wrong-results') {
        if (s.run !== 2) return ignore(s);
        // The search was recorded wrong: learn it again from step 3.
        const { reading: _r, pickTarget: _p, ...rest } = s;
        return to({ ...rest, recheck: false }, { step: 'search', run: 1 });
      }
      return to(s, { busy: true, pickTarget: e.target, recheck: s.recheck || s.run === 2 }, [
        { do: 'next-proposal', target: e.target },
      ]);
    }
    case 'no-availability': {
      const allowed = s.step === 'whats-wrong'
        || ((s.step === 'confirm' || s.step === 'pick') && s.pickTarget === 'availability');
      if (!allowed) return ignore(s);
      const reading = s.reading ? { ...s.reading, stock: null, hasAvailability: false } : undefined;
      const { pickTarget: _p, ...rest } = s;
      return to(rest, { step: 'confirm', busy: false, reading, recheck: s.recheck || s.run === 2 }, [
        { do: 'drop-availability' },
      ]);
    }
    case 'vat': {
      if (s.step !== 'vat') return ignore(s);
      return to(s, { step: s.ask?.needCurrency ? 'currency' : 'phrase2' }, [{ do: 'set-vat', mode: e.mode }]);
    }
    case 'currency': {
      if (s.step !== 'currency') return ignore(s);
      return to(s, { step: 'phrase2' }, [{ do: 'set-currency', currency: e.currency }]);
    }
    case 'phrase2': {
      if (s.step !== 'phrase2') return ignore(s);
      const phrase = e.text.trim();
      if (!phrase) return to(s, { message: MSG_EMPTY_PHRASE });
      return to(s, { phrase, run: 2, busy: true }, [{ do: 'search', run: 2, query: phrase }]);
    }
    case 'checked': {
      if (s.step !== 'checking') return ignore(s);
      // Checks that could not run never offer saving.
      if (e.failed) return to(s, { step: 'failed', busy: false, message: MSG_FAILED });
      return to(s, { step: 'summary', busy: false, notes: [...e.notes], ...(e.summary ? { summary: { ...e.summary } } : {}) });
    }
    case 'away': {
      if (!awaitsClick(s)) return ignore(s);
      const { away: _a, ...rest } = s;
      return to(rest, { message: s.message, ...(e.host === null ? {} : { away: e.host }) });
    }
    case 'pick-missed': {
      if (s.step !== 'pick') return ignore(s);
      if (e.target && e.target !== s.pickTarget) {
        // The click was right, something else is missing: point at that, without counting a round.
        // The controller only ever switches to the price.
        const message = s.pickTarget === 'cards' ? MSG_PICK_PRICE : MSG_PICK_PRICE_TOO;
        return to(s, { pickTarget: e.target, busy: true, message }, [
          { do: 'pick', target: e.target },
        ]);
      }
      // A click that gave nothing usable is a correction round: point again, until the rounds run out.
      const rounds = s.rounds + 1;
      if (rounds > MAX_ROUNDS) return to(s, { step: 'failed', rounds, busy: false, message: MSG_FAILED });
      const target = e.target ?? s.pickTarget ?? 'cards';
      return to(s, { rounds, pickTarget: target, busy: true, message: MSG_PICK_AGAIN }, [{ do: 'pick', target }]);
    }
    case 'save': {
      if (s.step !== 'summary') return ignore(s);
      return to(s, { busy: true }, [{ do: 'save' }]);
    }
    case 'saved': {
      if (s.step !== 'summary' || !s.busy) return ignore(s);
      if (e.outcome === 'ok') return to(s, { step: 'done', busy: false });
      if (e.outcome === 'refused') return to(s, { step: 'failed', busy: false, message: MSG_FAILED });
      return to(s, { busy: false, message: MSG_SAVE_FAILED });
    }
    case 'save-diagnostics': {
      if (s.step !== 'failed') return ignore(s);
      return { state: s, effects: [{ do: 'save-diagnostics' }] };
    }
  }
}

/** Waits for a click on a part of the store's search. */
function pointSearch(s: TeachState, part: SearchPart, patch: Partial<TeachState> = {}): Result {
  return to(s, { step: 'point-search', searchPart: part, searchMisses: 0, busy: true, ...patch }, [{ do: 'point-search', part }]);
}

function onYes(s: TeachState): Result {
  if (s.step !== 'confirm') return ignore(s);
  const base = { pickTarget: undefined };
  if (s.run === 1) {
    if (s.phrase === undefined) return to(s, { ...base, step: 'vat' });
    // Run 2 was already set up once: repeat it instead of asking about VAT again.
    return to(s, { ...base, step: 'phrase2', run: 2, busy: true, reading: undefined }, [
      { do: 'search', run: 2, query: s.phrase },
    ]);
  }
  if (s.recheck) {
    // After a fix in run 2, search the first phrase again and confirm both readings.
    return to(s, { ...base, step: 'confirm', run: 1, busy: true, recheck: false, reading: undefined }, [
      { do: 'search', run: 1 },
    ]);
  }
  return to(s, { ...base, step: 'checking', busy: true }, [{ do: 'run-checks' }]);
}

function onRead(s: TeachState, e: Extract<TeachEvent, { type: 'read' }>): Result {
  if (!s.busy) return ignore(s);
  const ask = e.ask ?? s.ask;
  switch (s.step) {
    case 'point-search':
    case 'search-sent':
    case 'confirm': {
      if (s.step === 'confirm' && s.run !== 1) return ignore(s);
      // Run 1: the guess after the first search (or that search could not be sent), or the search repeated after a fix.
      if (e.problem === 'login') return to(s, { step: 'login', run: 1, busy: false, message: MSG_LOGIN_AGAIN });
      if (e.problem === 'too-few') {
        return to(s, { step: 'search', run: 1, busy: false, ask, message: MSG_POPULAR_PHRASE });
      }
      if (e.problem === 'no-results') {
        return to(s, { step: 'search', run: 1, busy: false, ask, message: MSG_NO_RESULTS_SEARCH });
      }
      if (!e.reading || e.problem) {
        // Most prices missing: ask to point at the price. Otherwise the product list was not found:
        // ask to point at the first and second product.
        const target: FixTarget = e.problem === 'few-prices' ? 'price' : 'cards';
        return to(s, { step: 'pick', run: 1, ask, pickTarget: target }, [{ do: 'pick', target }]);
      }
      return to(s, { step: 'confirm', run: 1, busy: false, ask, reading: e.reading });
    }
    case 'phrase2': {
      if (!e.reading) return to(s, { busy: false, ask, message: MSG_OTHER_PART });
      return to(s, { step: 'confirm', run: 2, busy: false, ask, reading: e.reading });
    }
    case 'whats-wrong': {
      // The answer to next-proposal: another proposal, or none left and the user points instead.
      const target = s.pickTarget ?? 'cards';
      if (!e.reading) return to(s, { step: 'pick', ask }, [{ do: 'pick', target }]);
      return to(s, { step: 'confirm', busy: false, ask, reading: e.reading, proposal: true });
    }
    case 'pick': {
      if (!e.reading) return to(s, { step: 'failed', busy: false, message: MSG_FAILED });
      return to(s, { step: 'confirm', busy: false, ask, reading: e.reading });
    }
    default:
      return ignore(s);
  }
}
