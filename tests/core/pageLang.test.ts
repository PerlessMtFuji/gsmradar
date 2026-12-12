import { describe, expect, it } from 'vitest';
import { acceptLanguage, storeIdOfPartition } from '../../src/core/pageLang';

describe('acceptLanguage', () => {
  it('asks for Polish unless the store is pinned to English, whatever the system language', () => {
    expect(acceptLanguage('pl')).toBe('pl-PL,pl;q=0.9,en;q=0.5');
    expect(acceptLanguage(undefined)).toBe('pl-PL,pl;q=0.9,en;q=0.5');
    expect(acceptLanguage('en')).toBe('en-US,en;q=0.9');
  });
});

describe('storeIdOfPartition', () => {
  it("names the store of a store's own session and nothing for any other", () => {
    expect(storeIdOfPartition('persist:store-magboss')).toBe('magboss');
    expect(storeIdOfPartition('persist:store-u-a-parts-shop')).toBe('u-a-parts-shop');
    expect(storeIdOfPartition('teach-guest-1')).toBeNull();
    expect(storeIdOfPartition('persist:other')).toBeNull();
  });
});
