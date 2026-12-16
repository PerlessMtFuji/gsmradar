import { describe, expect, it } from 'vitest';
import type { StoreInfo } from '../../src/shared/api';
import type { StoreStatus } from '../../src/shared/types';
import { loginRowsAfter, startEnds } from '../../src/renderer/startState';

const store = (id: string, extra: Partial<StoreInfo> = {}): StoreInfo => ({
  id,
  name: id,
  userAdded: false,
  supported: true,
  overridesSupported: false,
  currency: 'PLN',
  ...extra,
});
const guest: StoreStatus = { kind: 'ok', count: 2, guest: true };
const mine: StoreStatus = { kind: 'ok', count: 2, guest: false };
const st = (entries: [string, StoreStatus][]): Map<string, StoreStatus> => new Map(entries);
const clicked = (entries: [string, boolean][]): Map<string, boolean> => new Map(entries);

describe('loginRowsAfter', () => {
  it('adds a row for a login request and for guest prices', () => {
    const rows = loginRowsAfter(new Map(), ['a', 'b', 'c'], st([['a', guest], ['b', { kind: 'login' }], ['c', mine]]));
    expect([...rows]).toEqual([['a', false], ['b', false]]);
  });
  it.each<StoreStatus | undefined>([undefined, { kind: 'searching' }, { kind: 'empty' }, { kind: 'timeout' }, { kind: 'challenge' }, { kind: 'error', message: 'x' }, guest])(
    'keeps a clicked row until a login is confirmed (%o)',
    (status) => {
      expect([...loginRowsAfter(clicked([['a', true]]), ['a'], st(status ? [['a', status]] : []))]).toEqual([['a', true]]);
    },
  );
  it('drops a row once logged in, or no longer selected', () => {
    expect(loginRowsAfter(clicked([['a', true]]), ['a'], st([['a', mine]])).size).toBe(0);
    expect(loginRowsAfter(clicked([['a', true]]), ['b'], new Map()).size).toBe(0);
  });
  it('keeps the order of the selection and does not touch its input', () => {
    const before = clicked([['b', true]]);
    const rows = loginRowsAfter(before, ['a', 'b'], new Map<string, StoreStatus>([['a', { kind: 'login' }]]));
    expect([...rows]).toEqual([['a', false], ['b', true]]);
    expect([...before]).toEqual([['b', true]]);
  });
});

describe('startEnds', () => {
  it('ends by itself only when everything finished and nothing is left to say', () => {
    const [a, b] = [store('a'), store('b')];
    expect(startEnds([a, b], st([['a', mine], ['b', { kind: 'timeout' }]]), new Map())).toBe(true);
    expect(startEnds([a, b], st([['a', mine], ['b', { kind: 'searching' }]]), new Map())).toBe(false);
    expect(startEnds([a, b], st([['a', mine]]), new Map())).toBe(false);
    expect(startEnds([a], st([['a', { kind: 'empty' }]]), new Map())).toBe(false);
    expect(startEnds([a], st([['a', mine]]), clicked([['a', false]]))).toBe(false);
    expect(startEnds([store('a', { loginUnchecked: true })], st([['a', mine]]), new Map())).toBe(false);
  });
  it('does not end while a login request or guest prices still wait for a row', () => {
    const [a, b] = [store('a'), store('b')];
    expect(startEnds([a, b], st([['a', mine], ['b', { kind: 'login' }]]), new Map())).toBe(false);
    expect(startEnds([a, b], st([['a', mine], ['b', guest]]), new Map())).toBe(false);
  });
});
