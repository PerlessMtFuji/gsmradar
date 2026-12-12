import { describe, expect, it } from 'vitest';
import { slimPhones } from '../../scripts/update-phones.mjs';

describe('slimPhones', () => {
  it('keeps the name and the codes, drops the rest', () => {
    expect(slimPhones([{ name: 'Samsung Galaxy S23', models: 'SM-S911B, SM-S911B/DS,  SM-S9110', usb: 'x' }]))
      .toEqual([['Samsung Galaxy S23', ['SM-S911B', 'SM-S911B/DS', 'SM-S9110']]]);
  });
  it('keeps an entry without codes', () => {
    expect(slimPhones([{ name: 'Samsung Galaxy S23 FE' }, { name: 'Apple iPhone 13', models: null }]))
      .toEqual([['Apple iPhone 13', []], ['Samsung Galaxy S23 FE', []]]);
  });
  it('merges entries of the same name, without repeated or empty codes', () => {
    expect(slimPhones([{ name: 'vivo T5', models: 'V2501, ' }, { name: 'vivo T5', models: 'V2501, V2502' }]))
      .toEqual([['vivo T5', ['V2501', 'V2502']]]);
  });
  it('sorts by name', () => {
    expect(slimPhones([{ name: 'B' }, { name: 'A' }]).map((e) => e[0])).toEqual(['A', 'B']);
  });
  it('refuses a file of another shape', () => {
    expect(() => slimPhones({ phones: [] })).toThrow();
    expect(() => slimPhones([{ title: 'x' }])).toThrow();
    expect(() => slimPhones([])).toThrow();
  });
});
