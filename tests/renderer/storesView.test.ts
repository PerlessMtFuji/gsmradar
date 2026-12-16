// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { answeredText, renderStores, sortStores, storeNotice, storeState, type StoreState } from '../../src/renderer/storesView';
import type { StoreStatus } from '../../src/shared/types';

const text = (node: Element | null | undefined): string => node?.textContent ?? '';

describe('storeState', () => {
  it('maps each status kind to a state', () => {
    const table: [StoreStatus | undefined, StoreState][] = [
      [undefined, 'idle'],
      [{ kind: 'queued' }, 'busy'],
      [{ kind: 'searching' }, 'busy'],
      [{ kind: 'ok', count: 2, guest: false }, 'done'],
      [{ kind: 'empty' }, 'done'],
      [{ kind: 'login' }, 'action'],
      [{ kind: 'challenge' }, 'action'],
      [{ kind: 'error', message: 'x' }, 'action'],
      [{ kind: 'timeout' }, 'action'],
    ];
    for (const [status, state] of table) expect(storeState(status)).toBe(state);
  });
});

describe('storeNotice', () => {
  it('picks the notice', () => {
    expect(storeNotice({ kind: 'login' })).toBe('zaloguj');
    expect(storeNotice({ kind: 'challenge' })).toBe('wymaga weryfikacji');
    expect(storeNotice({ kind: 'ok', count: 1, guest: true })).toBe('ceny bez logowania');
    expect(storeNotice({ kind: 'ok', count: 1, guest: false, priceDoubt: true })).toBe('odczyt cen niepewny');
    expect(storeNotice({ kind: 'ok', count: 1, guest: false })).toBeNull();
    expect(storeNotice({ kind: 'timeout' })).toBeNull();
    expect(storeNotice(undefined)).toBeNull();
  });
});

describe('renderStores', () => {
  const stores = [
    { id: 'gsmok', name: 'GSMOK' },
    { id: 'ccs', name: 'CCS' },
    { id: 'new', name: 'Nowa' },
  ];

  it('counts the stores that answered', () => {
    const el = document.createElement('div');
    const statuses = new Map<string, StoreStatus>([
      ['gsmok', { kind: 'ok', count: 12, guest: false }],
      ['ccs', { kind: 'login' }],
      ['new', { kind: 'searching' }],
    ]);
    renderStores(el, stores, statuses);
    // The count lives in the header now; the column heading is only a name.
    expect(text(el.querySelector('h2.stores-title'))).toBe('Twoje hurtownie');
    expect(answeredText(stores, statuses)).toBe('1 z 3');
    // Results first, then the store still searching, the one that needs the user last.
    const buttons = [...el.querySelectorAll<HTMLElement>('ul.store-list button.store')];
    expect(buttons.map((b) => b.dataset['state'])).toEqual(['done', 'busy', 'action']);
    expect(buttons.map((b) => text(b.querySelector('.store-status')))).toEqual(['✓ 12', 'szuka…', 'zaloguj']);
  });

  it('gives a dash for the answered count before the first search', () => {
    expect(answeredText(stores, new Map())).toBe('—');
  });

  it('shows names only before the first search', () => {
    const el = document.createElement('div');
    renderStores(el, stores, new Map());
    expect(text(el.querySelector('h2.stores-title'))).toBe('Twoje hurtownie');
    expect(el.querySelector('.store-status')).toBeNull();
    expect(el.querySelector('.notice')).toBeNull();
    expect(el.querySelector('.notices')).toBeNull();
    const buttons = [...el.querySelectorAll<HTMLElement>('ul.store-list button.store')];
    expect(buttons.map((b) => text(b.querySelector('.store-name')))).toEqual(['GSMOK', 'CCS', 'Nowa']);
    expect(buttons.map((b) => b.dataset['state'])).toEqual(['idle', 'idle', 'idle']);
  });

  it('says nothing is selected', () => {
    const el = document.createElement('div');
    renderStores(el, [], new Map());
    expect(text(el.querySelector('p.stores-empty'))).toBe('Nie wybrano żadnej hurtowni');
    expect(el.querySelector('ul.store-list li')).toBeNull();
  });

  it('labels the login notice button "Zaloguj" and carries the store id', () => {
    const el = document.createElement('div');
    const statuses = new Map<string, StoreStatus>([
      ['ccs', { kind: 'login' }],
      ['new', { kind: 'challenge' }],
    ]);
    renderStores(el, stores, statuses);
    // One slip holds every store that needs the user, a row each.
    expect(el.querySelectorAll('div.notices').length).toBe(1);
    const notices = [...el.querySelectorAll<HTMLElement>('div.notices > div.notice')];
    expect(notices.map((n) => text(n.querySelector('strong')))).toEqual(['CCS: zaloguj', 'Nowa: wymaga weryfikacji']);
    const buttons = notices.map((n) => n.querySelector<HTMLElement>('button.store'));
    expect(buttons.map(text)).toEqual(['Zaloguj', 'Otwórz']);
    expect(buttons.map((b) => b?.dataset['storeId'])).toEqual(['ccs', 'new']);
    expect(buttons.map((b) => b?.getAttribute('aria-label'))).toEqual(['Zaloguj: CCS', 'Otwórz: Nowa']);
  });

  it('reads the name, the own marker and the status apart in the accessible name', () => {
    const el = document.createElement('div');
    const statuses = new Map<string, StoreStatus>([['u-nowa-pl', { kind: 'ok', count: 12, guest: false }]]);
    renderStores(el, [{ id: 'u-nowa-pl', name: 'GSMOK', userAdded: true }], statuses);
    expect(text(el.querySelector('ul.store-list button.store'))).toBe('GSMOK własna ✓ 12');
  });

  it('marks an own store', () => {
    const el = document.createElement('div');
    renderStores(
      el,
      [
        { id: 'gsmok', name: 'GSMOK', userAdded: false },
        { id: 'u-nowa-pl', name: 'Nowa', userAdded: true },
      ],
      new Map(),
    );
    const [builtIn, own] = [...el.querySelectorAll<HTMLElement>('ul.store-list button.store')];
    expect(builtIn?.querySelector('.own-store')).toBeNull();
    expect(text(own?.querySelector('.own-store'))).toBe('własna');
  });

  it('words a doubtful reading of a supported store as a change of its page', () => {
    const el = document.createElement('div');
    const statuses = new Map<string, StoreStatus>([['hurt', { kind: 'ok', count: 3, guest: false, priceDoubt: true }]]);
    renderStores(el, [{ id: 'hurt', name: 'Hurt', supported: true }], statuses);
    expect(text(el.querySelector('.store-status'))).toBe('✓ 3 · odczyt niepewny — hurtownia zmieniła stronę');
  });

  it('writes an error message as text', () => {
    const el = document.createElement('div');
    const statuses = new Map<string, StoreStatus>([['gsmok', { kind: 'error', message: '<img src=x>' }]]);
    renderStores(el, stores, statuses);
    expect(el.querySelector('img')).toBeNull();
    expect(text(el.querySelector('.store-status'))).toBe('błąd: <img src=x>');
  });
});

describe('sortStores', () => {
  const ids = (list: { id: string }[]) => list.map((s) => s.id);
  const of = (...list: string[]) => list.map((id) => ({ id }));

  it('puts results first, then searching, nothing found, needing the user, and never searched', () => {
    const statuses = new Map<string, StoreStatus>([
      ['login', { kind: 'login' }],
      ['empty', { kind: 'empty' }],
      ['busy', { kind: 'searching' }],
      ['ok', { kind: 'ok', count: 3, guest: false }],
      ['error', { kind: 'error', message: 'x' }],
    ]);
    expect(ids(sortStores(of('idle', 'login', 'empty', 'busy', 'ok', 'error'), statuses))).toEqual(['ok', 'busy', 'empty', 'login', 'error', 'idle']);
  });

  it('orders stores with results by the number of offers, most first', () => {
    const statuses = new Map<string, StoreStatus>([
      ['a', { kind: 'ok', count: 2, guest: false }],
      ['b', { kind: 'ok', count: 40, guest: true }],
      ['c', { kind: 'ok', count: 7, guest: false }],
    ]);
    expect(ids(sortStores(of('a', 'b', 'c'), statuses))).toEqual(['b', 'c', 'a']);
  });

  it('keeps the given order among equals, and leaves the given list alone', () => {
    const given = of('x', 'y', 'z');
    const statuses = new Map<string, StoreStatus>([
      ['y', { kind: 'ok', count: 5, guest: false }],
      ['z', { kind: 'ok', count: 5, guest: false }],
    ]);
    expect(ids(sortStores(given, statuses))).toEqual(['y', 'z', 'x']);
    expect(ids(given)).toEqual(['x', 'y', 'z']);
    expect(ids(sortStores(given, new Map()))).toEqual(['x', 'y', 'z']);
  });
});

describe('renderStores: narrowing the results to one store', () => {
  const stores = [
    { id: 'gsmok', name: 'GSMOK' },
    { id: 'ccs', name: 'CCS' },
  ];
  const statuses = new Map<string, StoreStatus>([
    ['gsmok', { kind: 'ok', count: 12, guest: false }],
    ['ccs', { kind: 'empty' }],
  ]);
  const draw = (active: string | null) => {
    const el = document.createElement('div');
    renderStores(el, stores, statuses, active);
    return el;
  };
  const filter = (el: HTMLElement, id: string) => el.querySelector<HTMLButtonElement>(`ul.store-list button.store-filter[data-store-id="${id}"]`);

  it('makes a store with results a toggle, and one without results inert', () => {
    const el = draw(null);
    expect(filter(el, 'gsmok')?.hasAttribute('aria-disabled')).toBe(false);
    expect(filter(el, 'gsmok')?.getAttribute('aria-pressed')).toBe('false');
    // Inert, but still reachable from the keyboard: its status ("brak wyników", an error) is read from it.
    expect(filter(el, 'ccs')?.getAttribute('aria-disabled')).toBe('true');
    expect(filter(el, 'ccs')?.disabled).toBe(false);
    expect(filter(el, 'ccs')?.hasAttribute('aria-pressed')).toBe(false);
  });

  it('shows which store the results are narrowed to', () => {
    expect(filter(draw('gsmok'), 'gsmok')?.getAttribute('aria-pressed')).toBe('true');
  });

  it("gives every store its own button for opening the store's window", () => {
    const open = [...draw(null).querySelectorAll<HTMLButtonElement>('ul.store-list button.store-open')];
    expect(open.map((b) => b.dataset['storeId'])).toEqual(['gsmok', 'ccs']);
    expect(open.map((b) => b.getAttribute('aria-label'))).toEqual(['Otwórz okno: GSMOK', 'Otwórz okno: CCS']);
    expect(open.every((b) => !b.disabled && b.type === 'button')).toBe(true);
  });

  it('marks the notice actions as openers too', () => {
    const el = document.createElement('div');
    renderStores(el, stores, new Map<string, StoreStatus>([['ccs', { kind: 'login' }]]), null);
    expect(el.querySelector('.notices button.store-open')?.getAttribute('aria-label')).toBe('Zaloguj: CCS');
  });
});

describe('storeNotice on the card', () => {
  it('leaves the login to the card, but not the other notices', () => {
    expect(storeNotice({ kind: 'login' }, true)).toBeNull();
    expect(storeNotice({ kind: 'ok', count: 1, guest: true }, true)).toBeNull();
    expect(storeNotice({ kind: 'ok', count: 1, guest: true, priceDoubt: true }, true)).toBe('odczyt cen niepewny');
    expect(storeNotice({ kind: 'challenge' }, true)).toBe('wymaga weryfikacji');
  });
  it('keeps the notices of a store off the red slip when the card has it, and no empty slip', () => {
    const el = document.createElement('div');
    const stores = [{ id: 'a', name: 'Alfa' }, { id: 'b', name: 'Beta' }];
    renderStores(el, stores, new Map<string, StoreStatus>([['a', { kind: 'login' }]]), null, new Set(['a']));
    expect(el.querySelector('.notices')).toBeNull();
    renderStores(el, stores, new Map<string, StoreStatus>([['a', { kind: 'login' }], ['b', { kind: 'challenge' }]]), null, new Set(['a']));
    const rows = [...el.querySelectorAll('.notice')].map((n) => n.textContent);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain('Beta: wymaga weryfikacji');
    expect(rows[0]).not.toContain('Alfa');
  });
});
