// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderStores, storeNotice, storeState, type StoreState } from '../../src/renderer/storesView';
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
    expect(text(el.querySelector('h2.stores-title'))).toBe('Twoje hurtownie · 2 z 3 odpowiedziało');
    const buttons = [...el.querySelectorAll<HTMLElement>('ul.store-list button.store')];
    expect(buttons.map((b) => b.dataset['state'])).toEqual(['done', 'action', 'busy']);
    expect(buttons.map((b) => text(b.querySelector('.store-status')))).toEqual(['✓ 12', 'zaloguj', 'szuka…']);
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
    // The list marks the stores the slip speaks for.
    expect([...el.querySelectorAll('ul.store-list li')].map((li) => li.classList.contains('noticed'))).toEqual([false, true, true]);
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
