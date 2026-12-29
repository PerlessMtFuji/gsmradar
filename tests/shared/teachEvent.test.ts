import { describe, expect, it } from 'vitest';
import { panelEvent } from '../../src/shared/api';

describe('panelEvent', () => {
  it('passes the answers the panel may give', () => {
    for (const e of [
      { type: 'address', text: 'sklep.pl' },
      { type: 'name', text: 'Sklep' },
      { type: 'logged-in' },
      { type: 'no-login' },
      { type: 'phrase1', text: 'ekran' },
      { type: 'results-visible' },
      { type: 'nothing-happened' },
      { type: 'yes' },
      { type: 'no' },
      { type: 'fix', target: 'price' },
      { type: 'fix', target: 'wrong-results' },
      { type: 'no-availability' },
      { type: 'vat', mode: 'netto' },
      { type: 'currency', currency: 'EUR' },
      { type: 'phrase2', text: 'bateria' },
      { type: 'save' },
      { type: 'cancel' },
      { type: 'save-diagnostics' },
    ]) {
      expect(panelEvent(e)).toEqual(e);
    }
  });

  it('drops extra fields', () => {
    expect(panelEvent({ type: 'yes', reading: { count: 1 } })).toEqual({ type: 'yes' });
  });

  it('refuses the controller answers, unknown events and bad values', () => {
    for (const e of [
      null, 'yes', 42, {}, { type: 'loaded', ok: true }, { type: 'read', reading: null }, { type: 'checked', notes: [] },
      { type: 'pick-missed' }, { type: 'challenge', on: false }, { type: 'closed' }, { type: 'what' },
      { type: 'search-pointed', ok: true }, { type: 'away', host: 'x.pl' }, { type: 'phrase1' }, { type: 'phrase1', text: 'x'.repeat(3000) },
      { type: 'address' }, { type: 'address', text: 5 }, { type: 'address', text: 'x'.repeat(3000) },
      { type: 'fix', target: 'everything' }, { type: 'vat', mode: 'half' }, { type: 'currency', currency: 'BTC' },
    ]) {
      expect(panelEvent(e)).toBeNull();
    }
  });
});
