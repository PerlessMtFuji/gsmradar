import { describe, expect, it } from 'vitest';
import { sanitizeLexicon, sanitizeSettings } from '../../src/shared/settings';
import { DEFAULT_SETTINGS } from '../../src/shared/types';

describe('sanitizeSettings', () => {
  it('falls back to defaults when nothing is stored', () => {
    expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
  });
  it('raises a timeout below 5 s', () => {
    expect(sanitizeSettings({ timeoutMs: 1 }).timeoutMs).toBe(5000);
  });
  it('caps a timeout above 60 s', () => {
    expect(sanitizeSettings({ timeoutMs: 999999 }).timeoutMs).toBe(60000);
  });
  it('replaces fields of the wrong type with defaults', () => {
    expect(sanitizeSettings({ compareVat: 'x', disabledStores: 'gsmok' })).toEqual(DEFAULT_SETTINGS);
    // The counter quotes customers brutto, so that is what a fresh install compares.
    expect(DEFAULT_SETTINGS.compareVat).toBe('brutto');
  });
  it('keeps valid settings as they are', () => {
    expect(sanitizeSettings({ disabledStores: ['gsmok'], timeoutMs: 20000, compareVat: 'brutto' })).toEqual({
      disabledStores: ['gsmok'],
      timeoutMs: 20000,
      compareVat: 'brutto',
      sort: 'price-asc',
      availableFirst: true,
    });
  });
  it('defaults the sort to cheapest first with available offers on top', () => {
    expect(sanitizeSettings({})).toMatchObject({ sort: 'price-asc', availableFirst: true });
  });
  it('keeps a valid sort and availableFirst', () => {
    expect(sanitizeSettings({ sort: 'price-desc', availableFirst: false })).toMatchObject({ sort: 'price-desc', availableFirst: false });
  });
  it('replaces an unknown sort and a non-boolean availableFirst with defaults', () => {
    expect(sanitizeSettings({ sort: 'cheapest', availableFirst: 'yes' })).toMatchObject({ sort: 'price-asc', availableFirst: true });
  });
});

describe('sanitizeLexicon', () => {
  const fallback = { synonyms: [['lcd', 'ekran']], variants: ['pro'] };

  it('keeps a well-formed lexicon', () => {
    const lexicon = { synonyms: [['bateria', 'akumulator']], variants: ['max'] };
    expect(sanitizeLexicon(lexicon, fallback)).toEqual(lexicon);
  });
  it('falls back when the file content is not a lexicon', () => {
    expect(sanitizeLexicon({ synonyms: 'lcd' }, fallback)).toEqual(fallback);
    expect(sanitizeLexicon(null, fallback)).toEqual(fallback);
    expect(sanitizeLexicon({ synonyms: [['a', 1]], variants: [] }, fallback)).toEqual(fallback);
  });
});
