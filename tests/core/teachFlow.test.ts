import { describe, expect, it } from 'vitest';
import {
  awayMessage,
  initialTeachState,
  MSG_ALREADY_KNOWN,
  MSG_EMPTY_PHRASE,
  MSG_FAILED,
  MSG_LOAD_FAILED,
  MSG_LOGIN_AGAIN,
  MSG_NO_RESULTS_SEARCH,
  MSG_NOT_ADDRESS,
  MSG_NOT_HTTPS,
  MSG_OTHER_PART,
  MSG_PICK_AGAIN,
  MSG_PICK_PRICE,
  MSG_PICK_PRICE_TOO,
  MSG_POINT_AGAIN,
  MSG_POPULAR_PHRASE,
  MSG_SAVE_FAILED,
  normalizeAddress,
  takenMessage,
  teachReduce,
  type Reading,
  type TeachEffect,
  type TeachEvent,
  type TeachState,
  type TeachStep,
} from '../../src/core/teachFlow';

const R1: Reading = { count: 24, title: 'Wyświetlacz iPhone 13 OLED', priceText: '189,00 zł', stock: true, hasAvailability: true };
const R2: Reading = { count: 12, title: 'Bateria Samsung A52', priceText: '59,00 zł', stock: false, hasAvailability: true };
const R3: Reading = { count: 24, title: 'Wyświetlacz iPhone 13 OLED', priceText: '179,00 zł', stock: true, hasAvailability: true };

/** Feeds events one by one; returns the final state and every effect along the way. */
function drive(s: TeachState, ...events: TeachEvent[]): { state: TeachState; effects: TeachEffect[] } {
  const effects: TeachEffect[] = [];
  for (const e of events) {
    const r = teachReduce(s, e);
    s = r.state;
    effects.push(...r.effects);
  }
  return { state: s, effects };
}

const ASK = { amountText: '189,00 zł', labelled: null, needCurrency: false } as const;

/** The first search: the phrase from the panel, the field pointed at, and results on the left. */
const SEARCHED: TeachEvent[] = [
  { type: 'phrase1', text: 'lcd iphone 13' },
  { type: 'search-pointed', ok: true },
  { type: 'results-visible' },
];

/** A fresh wizard driven up to the first confirmation (run 1, step 4). */
function atConfirm1(): TeachState {
  return drive(
    initialTeachState('new'),
    { type: 'address', text: 'sklep.pl' },
    { type: 'loaded', ok: true, name: 'Sklep' },
    { type: 'logged-in' },
    ...SEARCHED,
    { type: 'read', reading: R1, ask: ASK },
  ).state;
}

/** Driven up to the second confirmation (run 2, step 6). */
function atConfirm2(): TeachState {
  return drive(
    atConfirm1(),
    { type: 'yes' },
    { type: 'vat', mode: 'brutto' },
    { type: 'phrase2', text: 'bateria a52' },
    { type: 'read', reading: R2 },
  ).state;
}

describe('normalizeAddress', () => {
  it('adds https and trims spaces', () => {
    expect(normalizeAddress('  sklep.pl ')).toEqual({ url: 'https://sklep.pl/' });
  });
  it('keeps only the start of the address', () => {
    expect(normalizeAddress('www.sklep.pl/promocje?x=1')).toEqual({ url: 'https://www.sklep.pl/' });
  });
  it('accepts an https address', () => {
    expect(normalizeAddress('https://sklep.pl')).toEqual({ url: 'https://sklep.pl/' });
  });
  it('refuses http', () => {
    expect(normalizeAddress('http://sklep.pl')).toEqual({ error: 'Ta hurtownia nie ma bezpiecznego połączenia (https). Nie mogę jej dodać.' });
    expect(MSG_NOT_HTTPS).toBe('Ta hurtownia nie ma bezpiecznego połączenia (https). Nie mogę jej dodać.');
  });
  it.each(['localhost', '192.168.1.5', 'abc', '', '   ', 'ftp://sklep.pl', 'https://localhost', 'https://10.0.0.1/x'])(
    'refuses %j as not a store address',
    (text) => {
      expect(normalizeAddress(text)).toEqual({ error: 'To nie wygląda na adres hurtowni.' });
    },
  );
  it('exports the not-an-address message', () => {
    expect(MSG_NOT_ADDRESS).toBe('To nie wygląda na adres hurtowni.');
  });
});

describe('initialTeachState', () => {
  it('starts a new store at the address step', () => {
    expect(initialTeachState('new')).toEqual({
      step: 'address', stepNo: 1, reteach: false, run: 1, rounds: 0, notes: [], busy: false, challenge: false,
    });
  });
  it('starts reteaching at the login step', () => {
    const s = initialTeachState('reteach');
    expect(s.step).toBe('login');
    expect(s.stepNo).toBe(2);
    expect(s.reteach).toBe(true);
  });
});

describe('teachReduce — happy path', () => {
  it('walks every step from address to done with growing step numbers', () => {
    let s = initialTeachState('new');
    const steps: Array<[TeachStep, number]> = [];
    const all: TeachEffect[] = [];
    const go = (e: TeachEvent): TeachEffect[] => {
      const r = teachReduce(s, e);
      s = r.state;
      all.push(...r.effects);
      steps.push([s.step, s.stepNo]);
      return r.effects;
    };

    expect(go({ type: 'address', text: 'sklep.pl' })).toEqual([{ do: 'load', url: 'https://sklep.pl/' }]);
    expect(s.busy).toBe(true);
    expect(go({ type: 'loaded', ok: true, name: '  Sklep GSM  ' })).toEqual([]);
    expect(s.step).toBe('login');
    expect(s.name).toBe('Sklep GSM');
    expect(s.busy).toBe(false);
    expect(go({ type: 'logged-in' })).toEqual([]);
    expect(s.step).toBe('search');
    expect(s.busy).toBe(false);
    expect(go({ type: 'phrase1', text: ' lcd iphone 13 ' })).toEqual([{ do: 'point-search', part: 'field' }]);
    expect(s).toMatchObject({ step: 'point-search', searchPart: 'field', firstPhrase: 'lcd iphone 13', busy: true });
    expect(go({ type: 'search-pointed', ok: true })).toEqual([]);
    expect(s).toMatchObject({ step: 'search-sent', busy: false });
    expect(go({ type: 'results-visible' })).toEqual([{ do: 'guess' }]);
    expect(s.busy).toBe(true);
    expect(go({ type: 'read', reading: R1, ask: { amountText: '189,00 zł netto', labelled: 'netto', needCurrency: false } })).toEqual([]);
    expect(s.step).toBe('confirm');
    expect(s.run).toBe(1);
    expect(s.reading).toEqual(R1);
    expect(s.busy).toBe(false);
    expect(go({ type: 'yes' })).toEqual([]);
    expect(s.step).toBe('vat');
    expect(s.ask?.labelled).toBe('netto');
    expect(go({ type: 'vat', mode: 'netto' })).toEqual([{ do: 'set-vat', mode: 'netto' }]);
    expect(s.step).toBe('phrase2');
    expect(go({ type: 'phrase2', text: ' bateria a52 ' })).toEqual([{ do: 'search', run: 2, query: 'bateria a52' }]);
    expect(s.busy).toBe(true);
    expect(go({ type: 'read', reading: R2 })).toEqual([]);
    expect(s.step).toBe('confirm');
    expect(s.run).toBe(2);
    expect(s.reading).toEqual(R2);
    expect(go({ type: 'yes' })).toEqual([{ do: 'run-checks' }]);
    expect(s.step).toBe('checking');
    expect(s.busy).toBe(true);
    expect(go({ type: 'checked', notes: ['Uwaga 1'] })).toEqual([]);
    expect(s.step).toBe('summary');
    expect(s.notes).toEqual(['Uwaga 1']);
    expect(s.busy).toBe(false);
    expect(go({ type: 'save' })).toEqual([{ do: 'save' }]);
    expect(s).toMatchObject({ step: 'summary', busy: true });
    expect(go({ type: 'saved', outcome: 'ok' })).toEqual([]);
    expect(s).toMatchObject({ step: 'done', busy: false });

    expect(steps.map(([, n]) => n)).toEqual([1, 2, 3, 3, 3, 3, 4, 5, 6, 6, 6, 7, 7, 7, 7]);
    const nos = steps.map(([, n]) => n);
    for (let i = 1; i < nos.length; i++) expect(nos[i]!).toBeGreaterThanOrEqual(nos[i - 1]!);
    expect(all).not.toContainEqual({ do: 'discard' });
  });

  it('asks for the currency only when the price has no currency sign', () => {
    const s = drive(atConfirm1(), { type: 'read', reading: R1 }).state; // ignored: not busy
    expect(s.step).toBe('confirm');
    const withCurrency = drive(
      initialTeachState('new'),
      { type: 'address', text: 'sklep.pl' },
      { type: 'loaded', ok: true },
      { type: 'no-login' },
      ...SEARCHED,
      { type: 'read', reading: R1, ask: { amountText: '189,00', labelled: null, needCurrency: true } },
      { type: 'yes' },
      { type: 'vat', mode: 'nieznane' },
    );
    expect(withCurrency.state.step).toBe('currency');
    expect(withCurrency.state.stepNo).toBe(5);
    const r = teachReduce(withCurrency.state, { type: 'currency', currency: 'EUR' });
    expect(r.effects).toEqual([{ do: 'set-currency', currency: 'EUR' }]);
    expect(r.state.step).toBe('phrase2');
    expect(r.state.stepNo).toBe(6);
  });

  it('ignores an empty second phrase', () => {
    const s = drive(atConfirm1(), { type: 'yes' }, { type: 'vat', mode: 'brutto' }).state;
    const r = teachReduce(s, { type: 'phrase2', text: '   ' });
    expect(r.effects).toEqual([]);
    expect(r.state.step).toBe('phrase2');
    expect(r.state.busy).toBe(false);
  });
});

describe('teachReduce — address step', () => {
  it('stays on the address with the error for a bad address', () => {
    const r = teachReduce(initialTeachState('new'), { type: 'address', text: 'http://sklep.pl' });
    expect(r.effects).toEqual([]);
    expect(r.state.step).toBe('address');
    expect(r.state.message).toBe(MSG_NOT_HTTPS);
    expect(r.state.busy).toBe(false);
  });

  it('refuses a store that is already on the list', () => {
    const s = drive(initialTeachState('new'), { type: 'address', text: 'sklep.pl' }, { type: 'loaded', ok: true, alreadyKnown: true }).state;
    expect(s.step).toBe('address');
    expect(s.message).toBe('Ta hurtownia już jest na liście.');
    expect(MSG_ALREADY_KNOWN).toBe('Ta hurtownia już jest na liście.');
    expect(s.busy).toBe(false);
  });

  it('stays on the address when the page did not open', () => {
    const s = drive(initialTeachState('new'), { type: 'address', text: 'sklep.pl' }, { type: 'loaded', ok: false }).state;
    expect(s.step).toBe('address');
    expect(s.message).toBe(MSG_LOAD_FAILED);
    expect(s.busy).toBe(false);
  });

  it('clears the message once a good address is given', () => {
    const s = drive(initialTeachState('new'), { type: 'address', text: 'abc' }, { type: 'address', text: 'sklep.pl' }).state;
    expect(s.message).toBeUndefined();
  });
});

describe('teachReduce — store name', () => {
  it('sets a trimmed name in any step before done, even while busy', () => {
    let s = drive(initialTeachState('new'), { type: 'address', text: 'sklep.pl' }).state;
    expect(s.busy).toBe(true);
    s = teachReduce(s, { type: 'name', text: '  Mój sklep ' }).state;
    expect(s.name).toBe('Mój sklep');
    s = teachReduce(atConfirm2(), { type: 'name', text: 'Inna nazwa' }).state;
    expect(s.name).toBe('Inna nazwa');
  });
  it('ignores an empty name', () => {
    const s = drive(atConfirm1(), { type: 'name', text: '   ' }).state;
    expect(s.name).toBe('Sklep');
  });
  it('ignores a name once done', () => {
    const done = drive(atConfirm1(), { type: 'cancel' }).state;
    const r = teachReduce(done, { type: 'name', text: 'X' });
    expect(r.state).toBe(done);
  });
});

describe('teachReduce — login answers', () => {
  it('records that the store needs no login', () => {
    const s = drive(initialTeachState('reteach'), { type: 'no-login' }).state;
    expect(s.loginAnswer).toBe('none');
    expect(s.step).toBe('search');
  });
  it('records that the user logged in', () => {
    const s = drive(initialTeachState('reteach'), { type: 'logged-in' }).state;
    expect(s.loginAnswer).toBe('logged-in');
  });
});

describe('teachReduce — the first search', () => {
  const atSearch = (): TeachState => drive(initialTeachState('reteach'), { type: 'logged-in' }).state;
  const pointing = (): TeachState => drive(atSearch(), { type: 'phrase1', text: 'bateria' }).state;
  const sent = (): TeachState => drive(pointing(), { type: 'search-pointed', ok: true }).state;

  it.each(['', '   ', 'a', ' b '])('refuses the phrase %j', (text) => {
    const r = teachReduce(atSearch(), { type: 'phrase1', text });
    expect(r.state).toMatchObject({ step: 'search', busy: false, message: MSG_EMPTY_PHRASE });
    expect(r.state.firstPhrase).toBeUndefined();
    expect(r.effects).toEqual([]);
  });

  it('asks for the button when nothing happened, as often as needed', () => {
    let s = sent();
    for (let i = 0; i < 2; i++) {
      const r = teachReduce(s, { type: 'nothing-happened' });
      expect(r.state).toMatchObject({ step: 'point-search', stepNo: 3, searchPart: 'button', busy: true, firstPhrase: 'bateria' });
      expect(r.effects).toEqual([{ do: 'point-search', part: 'button' }]);
      s = teachReduce(r.state, { type: 'search-pointed', ok: true }).state;
      expect(s).toMatchObject({ step: 'search-sent', busy: false });
    }
  });

  it.each(['field', 'button'] as const)('points at the %s again after a miss, and goes back to the phrase after the third', (part) => {
    let s = part === 'field' ? pointing() : drive(sent(), { type: 'nothing-happened' }).state;
    for (let i = 0; i < 2; i++) {
      const r = teachReduce(s, { type: 'search-pointed', ok: false });
      expect(r.state).toMatchObject({ step: 'point-search', searchPart: part, busy: true, message: MSG_POINT_AGAIN, rounds: 0 });
      expect(r.effects).toEqual([{ do: 'point-search', part }]);
      s = r.state;
    }
    const r = teachReduce(s, { type: 'search-pointed', ok: false });
    expect(r.state).toMatchObject({ step: 'search', busy: false, firstPhrase: 'bateria', rounds: 0 });
    expect(r.state.message).toBe(
      `Nie udało się wskazać pola. Wpisz część jeszcze raz i kliknij ${part === 'field' ? 'samo pole wyszukiwania' : 'sam przycisk szukania'}.`,
    );
    expect(r.effects).toEqual([]);
    // The next try has three clicks again.
    const again = drive(r.state, { type: 'phrase1', text: 'ekran' }, { type: 'search-pointed', ok: false }, { type: 'search-pointed', ok: false });
    expect(again.state).toMatchObject({ step: 'point-search', firstPhrase: 'ekran' });
  });

  it('counts the misses of the button apart from those of the field', () => {
    const miss: TeachEvent = { type: 'search-pointed', ok: false };
    const s = drive(pointing(), miss, miss, { type: 'search-pointed', ok: true }, { type: 'nothing-happened' }, miss, miss).state;
    expect(s).toMatchObject({ step: 'point-search', searchPart: 'button' });
  });

  it.each([
    ['while pointing', pointing],
    ['after sending', () => teachReduce(sent(), { type: 'results-visible' }).state],
  ])('ends %s with a message when the search could not be sent or read', (_name, make) => {
    const gone = teachReduce(make(), { type: 'read', reading: null, problem: 'no-results' });
    expect(gone.state).toMatchObject({ step: 'search', busy: false, message: MSG_NO_RESULTS_SEARCH });
    expect(gone.effects).toEqual([]);
    const login = teachReduce(make(), { type: 'read', reading: null, problem: 'login' });
    expect(login.state).toMatchObject({ step: 'login', stepNo: 2, busy: false, message: MSG_LOGIN_AGAIN });
    expect(login.effects).toEqual([]);
    expect(MSG_LOGIN_AGAIN).toBe('Hurtownia prosi o ponowne zalogowanie. Zaloguj się po lewej i spróbuj jeszcze raz.');
    const back = teachReduce(login.state, { type: 'logged-in' });
    expect(back.state).toMatchObject({ step: 'search', firstPhrase: 'bateria' });
    expect(back.state.message).toBeUndefined();
  });

  describe('while a pick waits on a page outside the store', () => {
    const away = (host: string | null): TeachEvent => ({ type: 'away', host });
    const picking = (): TeachState =>
      drive(atConfirm1(), { type: 'no' }, { type: 'fix', target: 'availability' }, { type: 'read', reading: null }).state;

    it.each([['the search field', pointing], ['a product', picking]])('names its host until it is back, pointing at %s', (_name, make) => {
      const before = { ...make(), message: MSG_POINT_AGAIN };
      const out = teachReduce(before, away('nowy.test'));
      expect(out).toEqual({ state: { ...before, away: 'nowy.test' }, effects: [] });
      expect(teachReduce(out.state, away('inny.test')).state.away).toBe('inny.test');
      expect(teachReduce(out.state, away(null))).toEqual({ state: before, effects: [] });
    });

    it('forgets it when the wizard goes on to something else', () => {
      const out = teachReduce(picking(), away('nowy.test')).state;
      expect(teachReduce(out, { type: 'no-availability' }).state).not.toHaveProperty('away');
      expect(teachReduce(out, { type: 'cancel' }).state).not.toHaveProperty('away');
      const search = teachReduce(pointing(), away('nowy.test')).state;
      expect(teachReduce(search, { type: 'read', reading: null, problem: 'no-results' }).state).not.toHaveProperty('away');
    });

    it('says what to do, in the words for a new store or for one taught again', () => {
      expect(awayMessage('nowy.test', false)).toBe(
        'Po lewej jest strona nowy.test. Wróć na stronę hurtowni. Jeśli hurtownia zmieniła adres, zamknij to okno i dodaj ją od nowa.',
      );
      expect(awayMessage('nowy.test', true)).toBe(
        'Po lewej jest strona nowy.test. Wróć na stronę hurtowni. Jeśli hurtownia zmieniła adres, usuń ją i dodaj od nowa.',
      );
    });
  });

  it('takes answers only at their own step', () => {
    for (const [s, e] of [
      [atSearch(), { type: 'away', host: 'nowy.test' }],
      [sent(), { type: 'away', host: 'nowy.test' }],
      [atSearch(), { type: 'results-visible' }],
      [atSearch(), { type: 'nothing-happened' }],
      [atSearch(), { type: 'search-pointed', ok: true }],
      [pointing(), { type: 'phrase1', text: 'inna' }],
      [pointing(), { type: 'results-visible' }],
      [sent(), { type: 'phrase1', text: 'inna' }],
      [sent(), { type: 'search-pointed', ok: false }],
      [atConfirm1(), { type: 'search-pointed', ok: true }],
    ] as Array<[TeachState, TeachEvent]>) {
      expect(teachReduce(s, e)).toEqual({ state: s, effects: [] });
    }
  });

  it('asks for the part in the panel, not on the left', () => {
    for (const m of [MSG_POPULAR_PHRASE, MSG_NO_RESULTS_SEARCH]) {
      expect(m).toContain('Wpisz');
      expect(m).not.toContain('po lewej');
    }
  });
});

describe('teachReduce — search step problems', () => {
  const searching = (): TeachState =>
    drive(initialTeachState('reteach'), { type: 'logged-in' }, ...SEARCHED).state;

  it('asks for a more popular phrase when too few products were found', () => {
    const r = teachReduce(searching(), { type: 'read', reading: R1, problem: 'too-few' });
    expect(r.state.step).toBe('search');
    expect(r.state.stepNo).toBe(3);
    expect(r.state.message).toBe(MSG_POPULAR_PHRASE);
    expect(r.state.busy).toBe(false);
    expect(r.state.firstPhrase).toBe('lcd iphone 13');
    expect(r.effects).toEqual([]);
  });

  it('asks for another search when there are no results', () => {
    const r = teachReduce(searching(), { type: 'read', reading: null, problem: 'no-results' });
    expect(r.state.step).toBe('search');
    expect(r.state.message).toBe(MSG_NO_RESULTS_SEARCH);
    expect(r.state.busy).toBe(false);
    expect(r.effects).toEqual([]);
  });

  it('asks to point at the products when the list was not found', () => {
    const r = teachReduce(searching(), { type: 'read', reading: null, problem: 'not-cards' });
    expect(r.state.step).toBe('pick');
    expect(r.state.pickTarget).toBe('cards');
    expect(r.state.stepNo).toBe(4);
    expect(r.effects).toEqual([{ do: 'pick', target: 'cards' }]);
  });

  it('asks to point at the price when most prices are missing', () => {
    const r = teachReduce(searching(), { type: 'read', reading: R1, problem: 'few-prices' });
    expect(r.state.step).toBe('pick');
    expect(r.state.pickTarget).toBe('price');
    expect(r.effects).toEqual([{ do: 'pick', target: 'price' }]);
  });

  it('ignores a reading while the user is still searching', () => {
    const s = drive(initialTeachState('reteach'), { type: 'logged-in' }).state;
    const r = teachReduce(s, { type: 'read', reading: R1 });
    expect(r.state).toBe(s);
    expect(r.effects).toEqual([]);
  });
});

describe('teachReduce — corrections', () => {
  it('shows the next proposal, then asks to point when proposals run out', () => {
    let r = teachReduce(atConfirm1(), { type: 'no' });
    expect(r.state.step).toBe('whats-wrong');
    expect(r.state.rounds).toBe(1);
    expect(r.state.stepNo).toBe(4);
    r = teachReduce(r.state, { type: 'fix', target: 'price' });
    expect(r.effects).toEqual([{ do: 'next-proposal', target: 'price' }]);
    expect(r.state.busy).toBe(true);
    expect(r.state.pickTarget).toBe('price');
    r = teachReduce(r.state, { type: 'read', reading: R3 });
    expect(r.state.step).toBe('confirm');
    expect(r.state.reading).toEqual(R3);
    expect(r.state.busy).toBe(false);
    r = teachReduce(r.state, { type: 'no' });
    expect(r.state.rounds).toBe(1); // rejecting an automatic proposal is free
    r = teachReduce(r.state, { type: 'fix', target: 'price' });
    r = teachReduce(r.state, { type: 'read', reading: null });
    expect(r.state.step).toBe('pick');
    expect(r.state.pickTarget).toBe('price');
    expect(r.effects).toEqual([{ do: 'pick', target: 'price' }]);
    r = teachReduce(r.state, { type: 'read', reading: R3 });
    expect(r.state.step).toBe('confirm');
    expect(r.state.reading).toEqual(R3);
    r = teachReduce(r.state, { type: 'yes' });
    expect(r.state.step).toBe('vat');
  });

  it('drops availability from the questions', () => {
    let r = teachReduce(drive(atConfirm1(), { type: 'no' }).state, { type: 'fix', target: 'availability' });
    expect(r.effects).toEqual([{ do: 'next-proposal', target: 'availability' }]);
    r = teachReduce(r.state, { type: 'read', reading: R3 });
    expect(r.state.step).toBe('confirm');
    r = teachReduce(r.state, { type: 'no-availability' });
    expect(r.effects).toEqual([{ do: 'drop-availability' }]);
    expect(r.state.step).toBe('confirm');
    expect(r.state.reading?.hasAvailability).toBe(false);
    expect(r.state.reading?.stock).toBeNull();
  });

  it('drops availability straight from the what-is-wrong question', () => {
    const r = teachReduce(drive(atConfirm1(), { type: 'no' }).state, { type: 'no-availability' });
    expect(r.effects).toEqual([{ do: 'drop-availability' }]);
    expect(r.state.step).toBe('confirm');
  });

  it('drops availability while asked to point at it', () => {
    const s = drive(atConfirm1(), { type: 'no' }, { type: 'fix', target: 'availability' }, { type: 'read', reading: null }).state;
    expect(s.step).toBe('pick');
    const r = teachReduce(s, { type: 'no-availability' });
    expect(r.effects).toEqual([{ do: 'drop-availability' }]);
    expect(r.state.step).toBe('confirm');
    expect(r.state.busy).toBe(false);
  });

  it('does not offer wrong results in the first run', () => {
    const s = drive(atConfirm1(), { type: 'no' }).state;
    const r = teachReduce(s, { type: 'fix', target: 'wrong-results' });
    expect(r.state).toBe(s);
    expect(r.effects).toEqual([]);
  });

  it('fails when pointing gives no reading either', () => {
    const s = drive(atConfirm1(), { type: 'no' }, { type: 'fix', target: 'cards' }, { type: 'read', reading: null }).state;
    expect(s.step).toBe('pick');
    const r = teachReduce(s, { type: 'read', reading: null });
    expect(r.state.step).toBe('failed');
    expect(r.state.message).toBe(MSG_FAILED);
  });
});

describe('teachReduce — second run', () => {
  it('goes back to the search after wrong results', () => {
    const r = drive(atConfirm2(), { type: 'no' }, { type: 'fix', target: 'wrong-results' });
    expect(r.state.step).toBe('search');
    expect(r.state.stepNo).toBe(3);
    expect(r.state.run).toBe(1);
    expect(r.state.rounds).toBe(1);
    expect(r.effects).toEqual([]);
  });

  it('after re-learning the search, confirms run 1 then repeats run 2 without asking about VAT again', () => {
    const s = drive(
      atConfirm2(),
      { type: 'no' },
      { type: 'fix', target: 'wrong-results' },
      ...SEARCHED,
      { type: 'read', reading: R1 },
    ).state;
    expect(s.step).toBe('confirm');
    expect(s.run).toBe(1);
    const r = teachReduce(s, { type: 'yes' });
    expect(r.effects).toEqual([{ do: 'search', run: 2, query: 'bateria a52' }]);
    expect(r.state.run).toBe(2);
    expect(r.state.stepNo).toBe(6);
    expect(r.state.busy).toBe(true);
  });

  it('after a fix, searches the first phrase again and asks to confirm both readings', () => {
    let r = drive(atConfirm2(), { type: 'no' }, { type: 'fix', target: 'price' });
    expect(r.effects).toEqual([{ do: 'next-proposal', target: 'price' }]);
    r = drive(r.state, { type: 'read', reading: R2 });
    expect(r.state.step).toBe('confirm');
    expect(r.state.run).toBe(2);
    r = drive(r.state, { type: 'yes' });
    expect(r.effects).toEqual([{ do: 'search', run: 1 }]);
    expect(r.state.run).toBe(1);
    expect(r.state.busy).toBe(true);
    r = drive(r.state, { type: 'read', reading: R1 });
    expect(r.state.step).toBe('confirm');
    expect(r.state.run).toBe(1);
    expect(r.state.stepNo).toBe(4);
    r = drive(r.state, { type: 'yes' });
    expect(r.effects).toEqual([{ do: 'search', run: 2, query: 'bateria a52' }]);
    r = drive(r.state, { type: 'read', reading: R2 }, { type: 'yes' });
    expect(r.effects).toEqual([{ do: 'run-checks' }]);
    expect(r.state.step).toBe('checking');
  });

  it('asks for another part when the second phrase finds nothing', () => {
    const s = drive(atConfirm1(), { type: 'yes' }, { type: 'vat', mode: 'brutto' }, { type: 'phrase2', text: 'xyz' }).state;
    const r = teachReduce(s, { type: 'read', reading: null, problem: 'no-results' });
    expect(r.state.step).toBe('phrase2');
    expect(r.state.message).toBe(MSG_OTHER_PART);
    expect(r.state.busy).toBe(false);
    expect(r.effects).toEqual([]);
  });
});

/** Rejects the current reading, runs out of proposals and points at the title: one counted round. */
const PICK_ROUND: TeachEvent[] = [
  { type: 'no' }, { type: 'fix', target: 'title' }, { type: 'read', reading: null }, { type: 'read', reading: R1 },
];

describe('teachReduce — failing', () => {
  it('fails on the fourth round of corrections and offers saving the page', () => {
    let s = atConfirm1();
    for (let i = 0; i < 3; i++) {
      s = drive(s, ...PICK_ROUND).state;
      expect(s.step).toBe('confirm');
    }
    expect(s.rounds).toBe(3);
    const failed = teachReduce(s, { type: 'no' }).state;
    expect(failed.step).toBe('failed');
    expect(failed.message).toBe('Nie umiem odczytać tej hurtowni.');
    expect(failed.stepNo).toBe(4);
    const r = teachReduce(failed, { type: 'save-diagnostics' });
    expect(r.effects).toEqual([{ do: 'save-diagnostics' }]);
    expect(r.state).toEqual(failed);
  });

  it('does not fail when three automatic proposals in a row are rejected, and asks to point', () => {
    let s = drive(atConfirm1(), { type: 'no' }).state;
    expect(s.rounds).toBe(1);
    for (let i = 0; i < 3; i++) {
      s = drive(s, { type: 'fix', target: 'price' }, { type: 'read', reading: R3 }, { type: 'no' }).state;
      expect(s.step).toBe('whats-wrong');
      expect(s.rounds).toBe(1);
    }
    const r = drive(s, { type: 'fix', target: 'price' }, { type: 'read', reading: null });
    expect(r.state.step).toBe('pick');
    expect(r.effects).toEqual([{ do: 'next-proposal', target: 'price' }, { do: 'pick', target: 'price' }]);
  });

  it('counts rejecting a reading the user pointed at', () => {
    const s = drive(
      atConfirm1(),
      { type: 'no' }, { type: 'fix', target: 'price' }, { type: 'read', reading: null }, { type: 'read', reading: R3 },
    ).state;
    expect(s.step).toBe('confirm');
    expect(s.rounds).toBe(1);
    expect(teachReduce(s, { type: 'no' }).state.rounds).toBe(2);
  });

  it('counts rejecting a second-run reading', () => {
    expect(teachReduce(atConfirm2(), { type: 'no' }).state.rounds).toBe(1);
  });
});

describe('teachReduce — cancel and close', () => {
  const states: Array<[string, () => TeachState]> = [
    ['address', () => initialTeachState('new')],
    ['address busy', () => drive(initialTeachState('new'), { type: 'address', text: 'sklep.pl' }).state],
    ['login', () => initialTeachState('reteach')],
    ['search', () => drive(initialTeachState('reteach'), { type: 'logged-in' }).state],
    ['point-search', () => drive(initialTeachState('reteach'), { type: 'logged-in' }, SEARCHED[0]!).state],
    ['search-sent', () => drive(initialTeachState('reteach'), { type: 'logged-in' }, SEARCHED[0]!, SEARCHED[1]!).state],
    ['confirm', atConfirm1],
    ['whats-wrong', () => drive(atConfirm1(), { type: 'no' }).state],
    ['pick', () => drive(atConfirm1(), { type: 'no' }, { type: 'fix', target: 'price' }, { type: 'read', reading: null }).state],
    ['vat', () => drive(atConfirm1(), { type: 'yes' }).state],
    ['phrase2', () => drive(atConfirm1(), { type: 'yes' }, { type: 'vat', mode: 'brutto' }).state],
    ['checking', () => drive(atConfirm2(), { type: 'yes' }).state],
    ['summary', () => drive(atConfirm2(), { type: 'yes' }, { type: 'checked', notes: [] }).state],
    ['failed', () => drive(atConfirm1(), ...PICK_ROUND, ...PICK_ROUND, ...PICK_ROUND, { type: 'no' }).state],
    ['challenge', () => drive(atConfirm1(), { type: 'challenge', on: true }).state],
  ];

  for (const [name, make] of states) {
    for (const type of ['cancel', 'closed'] as const) {
      it(`${type} in ${name} discards and ends`, () => {
        const r = teachReduce(make(), { type });
        expect(r.effects).toEqual([{ do: 'discard' }]);
        expect(r.state.step).toBe('done');
      });
    }
  }

  it('the failed fixture really is failed', () => {
    expect(states.find(([n]) => n === 'failed')![1]().step).toBe('failed');
  });

  it('ignores cancel and close once done', () => {
    const done = drive(atConfirm1(), { type: 'cancel' }).state;
    for (const type of ['cancel', 'closed'] as const) {
      const r = teachReduce(done, { type });
      expect(r.effects).toEqual([]);
      expect(r.state).toBe(done);
    }
  });
});

describe('teachReduce — store verification', () => {
  it('pauses the user answers but cancel, close, name and the end of the verification', () => {
    const s = drive(atConfirm1(), { type: 'challenge', on: true }).state;
    expect(s.challenge).toBe(true);
    for (const e of [{ type: 'yes' }, { type: 'no' }, { type: 'save' }, { type: 'no-availability' }] as TeachEvent[]) {
      const r = teachReduce(s, e);
      expect(r.state).toBe(s);
      expect(r.effects).toEqual([]);
    }
    const back = teachReduce(s, { type: 'challenge', on: false }).state;
    expect(back.challenge).toBe(false);
    expect(teachReduce(back, { type: 'yes' }).state.step).toBe('vat');
  });

  it('applies a page load that finishes during the verification, then carries on', () => {
    let s = drive(initialTeachState('new'), { type: 'address', text: 'sklep.pl' }, { type: 'challenge', on: true }).state;
    s = teachReduce(s, { type: 'loaded', ok: true, name: 'Sklep' }).state;
    expect(s.step).toBe('login');
    expect(s.busy).toBe(false);
    expect(s.challenge).toBe(true);
    expect(teachReduce(s, { type: 'logged-in' }).state).toBe(s); // user answers still wait
    s = teachReduce(s, { type: 'challenge', on: false }).state;
    const r = teachReduce(s, { type: 'logged-in' });
    expect(r.state.step).toBe('search');
    expect(r.effects).toEqual([]);
  });

  it('applies a reading that arrives during the verification, then carries on', () => {
    let s = drive(initialTeachState('reteach'), { type: 'logged-in' }, ...SEARCHED, { type: 'challenge', on: true }).state;
    s = teachReduce(s, { type: 'read', reading: R1, ask: ASK }).state;
    expect(s.step).toBe('confirm');
    expect(s.reading).toEqual(R1);
    expect(s.busy).toBe(false);
    expect(s.challenge).toBe(true);
    s = teachReduce(s, { type: 'challenge', on: false }).state;
    expect(teachReduce(s, { type: 'yes' }).state.step).toBe('vat');
  });

  it('keeps the summary data the checks send: both runs and the VAT choice', () => {
    const summary = { run1: 24, run2: 7, vatMode: 'brutto' as const };
    const s = drive(atConfirm2(), { type: 'yes' }, { type: 'checked', notes: [], summary }).state;
    expect(s.step).toBe('summary');
    expect(s.summary).toEqual(summary);
    // A failed check shows no summary data.
    const failed = drive(atConfirm2(), { type: 'yes' }, { type: 'checked', notes: [], failed: true, summary }).state;
    expect(failed.step).toBe('failed');
    expect(failed.summary).toBeUndefined();
  });

  it('applies the check results that arrive during the verification, then carries on', () => {
    let s = drive(atConfirm2(), { type: 'yes' }, { type: 'challenge', on: true }).state;
    expect(s.step).toBe('checking');
    s = teachReduce(s, { type: 'checked', notes: ['Uwaga'] }).state;
    expect(s.step).toBe('summary');
    expect(s.notes).toEqual(['Uwaga']);
    expect(s.busy).toBe(false);
    expect(s.summary).toBeUndefined();
    s = teachReduce(s, { type: 'challenge', on: false }).state;
    const r = teachReduce(s, { type: 'save' });
    expect(r.state).toMatchObject({ step: 'summary', busy: true });
    expect(r.effects).toEqual([{ do: 'save' }]);
  });
});

describe('teachReduce — saving', () => {
  const saving = (): TeachState => drive(atConfirm2(), { type: 'yes' }, { type: 'checked', notes: ['Uwaga'] }, { type: 'save' }).state;

  it('saves once however often the button is clicked', () => {
    expect(teachReduce(saving(), { type: 'save' }).effects).toEqual([]);
  });

  it('stays at the summary when the disk refused, and may be tried again', () => {
    const { state } = teachReduce(saving(), { type: 'saved', outcome: 'error' });
    expect(state).toMatchObject({ step: 'summary', busy: false, message: MSG_SAVE_FAILED, notes: ['Uwaga'] });
    const again = teachReduce(state, { type: 'save' });
    expect(again.effects).toEqual([{ do: 'save' }]);
    expect(again.state.message).toBeUndefined();
    expect(teachReduce(state, { type: 'cancel' }).effects).toEqual([{ do: 'discard' }]);
  });

  it('fails for a store the list does not take', () => {
    expect(teachReduce(saving(), { type: 'saved', outcome: 'refused' }).state).toMatchObject({ step: 'failed', busy: false, message: MSG_FAILED });
  });

  it('hears of no save it did not ask for', () => {
    const summary = drive(atConfirm2(), { type: 'yes' }, { type: 'checked', notes: [] }).state;
    expect(teachReduce(summary, { type: 'saved', outcome: 'ok' }).state).toBe(summary);
    expect(teachReduce(atConfirm1(), { type: 'saved', outcome: 'ok' }).state.step).toBe('confirm');
  });

  it('says whose place an address would take, at the address step', () => {
    const s = drive(initialTeachState('new'), { type: 'address', text: 'a.b.pl' }, { type: 'loaded', ok: false, refused: takenMessage('Pierwsza') }).state;
    expect(s).toMatchObject({ step: 'address', busy: false });
    expect(s.message).toContain('Pierwsza');
  });
});

describe('teachReduce — busy', () => {
  it('ignores a double click while waiting for an answer', () => {
    const waiting = drive(atConfirm1(), { type: 'yes' }, { type: 'vat', mode: 'brutto' }, { type: 'phrase2', text: 'bateria' }).state;
    expect(waiting.busy).toBe(true);
    for (const e of [{ type: 'yes' }, { type: 'no' }, { type: 'phrase2', text: 'inna' }, { type: 'save' }] as TeachEvent[]) {
      const r = teachReduce(waiting, e);
      expect(r.state).toBe(waiting);
      expect(r.effects).toEqual([]);
    }
  });

  it('turns a second yes on the same confirmation into nothing', () => {
    const r1 = teachReduce(atConfirm2(), { type: 'yes' });
    const r2 = teachReduce(r1.state, { type: 'yes' });
    expect(r2.effects).toEqual([]);
    expect(r2.state).toBe(r1.state);
  });

  it('ignores the user search hint while waiting for the guess', () => {
    const s = drive(initialTeachState('reteach'), { type: 'logged-in' }, ...SEARCHED).state;
    const r = teachReduce(s, { type: 'results-visible' });
    expect(r.effects).toEqual([]);
    expect(r.state).toBe(s);
  });
});

describe('teachReduce — missed clicks', () => {
  /** At pointing at the price after the proposals ran out: round 1 used by the "no". */
  const atPick = (): TeachState =>
    drive(atConfirm1(), { type: 'no' }, { type: 'fix', target: 'price' }, { type: 'read', reading: null }).state;

  it('counts a round, asks again and points again at the same target', () => {
    const s = atPick();
    expect(s.rounds).toBe(1);
    const r = teachReduce(s, { type: 'pick-missed' });
    expect(r.state).toMatchObject({ step: 'pick', pickTarget: 'price', busy: true, rounds: 2, message: MSG_PICK_AGAIN });
    expect(r.effects).toEqual([{ do: 'pick', target: 'price' }]);
  });

  it('switches the target when the controller says what to point at', () => {
    const s = drive(atConfirm1(), { type: 'no' }, { type: 'fix', target: 'cards' }, { type: 'read', reading: null }).state;
    const r = teachReduce(s, { type: 'pick-missed', target: 'price' });
    expect(r.state).toMatchObject({ step: 'pick', pickTarget: 'price', busy: true });
    expect(r.effects).toEqual([{ do: 'pick', target: 'price' }]);
  });

  it('a switch to the price says the list is known, asks for the price and costs no round', () => {
    const s = drive(atConfirm1(), { type: 'no' }, { type: 'fix', target: 'cards' }, { type: 'read', reading: null }).state;
    const r = teachReduce(s, { type: 'pick-missed', target: 'price' });
    expect(r.state.rounds).toBe(s.rounds);
    expect(r.state.message).toBe(MSG_PICK_PRICE);
    expect(r.state.message).not.toBe(MSG_PICK_AGAIN);
  });

  it('a switch never fails the wizard, even with the rounds used up', () => {
    let s = drive(atConfirm1(), { type: 'no' }, { type: 'fix', target: 'cards' }, { type: 'read', reading: null }).state;
    s = drive(s, { type: 'pick-missed' }, { type: 'pick-missed' }).state;
    expect(s.rounds).toBe(3);
    const r = teachReduce(s, { type: 'pick-missed', target: 'price' });
    expect(r.state).toMatchObject({ step: 'pick', pickTarget: 'price', rounds: 3, message: MSG_PICK_PRICE });
  });

  it('a switch from a pointed name keeps the name and asks for the price', () => {
    const s = drive(atConfirm1(), { type: 'no' }, { type: 'fix', target: 'title' }, { type: 'read', reading: null }).state;
    const r = teachReduce(s, { type: 'pick-missed', target: 'price' });
    expect(r.state).toMatchObject({ pickTarget: 'price', rounds: s.rounds, message: MSG_PICK_PRICE_TOO });
  });

  it('naming the same target is a plain miss', () => {
    const s = atPick();
    const r = teachReduce(s, { type: 'pick-missed', target: 'price' });
    expect(r.state).toMatchObject({ rounds: 2, message: MSG_PICK_AGAIN });
  });

  it('fails on the fourth counted round', () => {
    let s = atPick();
    s = drive(s, { type: 'pick-missed' }, { type: 'pick-missed' }).state;
    expect(s).toMatchObject({ step: 'pick', rounds: 3 });
    const r = teachReduce(s, { type: 'pick-missed' });
    expect(r.state).toMatchObject({ step: 'failed', busy: false, message: MSG_FAILED });
    expect(r.effects).toEqual([]);
  });

  it('a good click after a miss is read as usual and clears the message', () => {
    const s = drive(atPick(), { type: 'pick-missed' }, { type: 'read', reading: R3 }).state;
    expect(s.step).toBe('confirm');
    expect(s.message).toBeUndefined();
  });

  it('is ignored outside pointing', () => {
    const s = atConfirm1();
    const r = teachReduce(s, { type: 'pick-missed' });
    expect(r.state).toBe(s);
    expect(r.effects).toEqual([]);
  });
});

describe('teachReduce — checks that could not run', () => {
  it('ends in failed with the diagnostics offer, not in a summary', () => {
    const checking = drive(atConfirm2(), { type: 'yes' }).state;
    expect(checking.step).toBe('checking');
    const r = teachReduce(checking, { type: 'checked', notes: [], failed: true });
    expect(r.state).toMatchObject({ step: 'failed', busy: false, message: MSG_FAILED });
    expect(teachReduce(r.state, { type: 'save' }).effects).toEqual([]);
    expect(teachReduce(r.state, { type: 'save-diagnostics' }).effects).toEqual([{ do: 'save-diagnostics' }]);
  });
});
