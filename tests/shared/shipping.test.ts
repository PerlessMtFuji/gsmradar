import { describe, expect, it } from 'vitest';
import { sanitizeShipping } from '../../src/shared/shipping';

const HOME = 'https://www.sklep.pl/';
const good = () => ({
  currency: 'PLN',
  vat: 'brutto',
  freeFrom: 500,
  freeNote: 'dla zamówień od 500 zł',
  methods: [
    { label: 'Kurier', cost: 19.9 },
    { label: 'Paczkomat', cost: 12 },
  ],
  checkedAt: '2026-12-10',
  sourceUrl: 'https://www.sklep.pl/dostawa',
});

describe('sanitizeShipping', () => {
  it('returns a valid object with methods sorted by cost', () => {
    const r = sanitizeShipping(good(), HOME);
    expect(r).toEqual({ ...good(), methods: [{ label: 'Paczkomat', cost: 12 }, { label: 'Kurier', cost: 19.9 }] });
  });

  it('accepts a minimal object and a subdomain source', () => {
    const min = { currency: 'EUR', vat: 'netto', methods: [{ label: 'DHL', cost: 0 }], checkedAt: '2026-01-02', sourceUrl: 'https://pomoc.sklep.pl/x' };
    expect(sanitizeShipping(min, HOME)).toEqual(min);
  });

  const bad: Array<[string, (o: Record<string, unknown>) => void]> = [
    ['empty methods', (o) => (o.methods = [])],
    ['methods not a list', (o) => (o.methods = 'x')],
    ['negative cost', (o) => (o.methods = [{ label: 'a', cost: -1 }])],
    ['NaN cost', (o) => (o.methods = [{ label: 'a', cost: NaN }])],
    ['Infinity cost', (o) => (o.methods = [{ label: 'a', cost: Infinity }])],
    ['string cost', (o) => (o.methods = [{ label: 'a', cost: '5' }])],
    ['zero freeFrom', (o) => (o.freeFrom = 0)],
    ['negative freeFrom', (o) => (o.freeFrom = -3)],
    ['empty label', (o) => (o.methods = [{ label: '', cost: 1 }])],
    ['long label', (o) => (o.methods = [{ label: 'x'.repeat(81), cost: 1 }])],
    ['long freeNote', (o) => (o.freeNote = 'x'.repeat(201))],
    ['bad date', (o) => (o.checkedAt = '10.12.2026')],
    ['http source', (o) => (o.sourceUrl = 'http://www.sklep.pl/dostawa')],
    ['foreign host', (o) => (o.sourceUrl = 'https://inny.pl/dostawa')],
    ['lookalike host', (o) => (o.sourceUrl = 'https://evilsklep.pl/')],
    ['unknown currency', (o) => (o.currency = 'CHF')],
    ['bad vat', (o) => (o.vat = 'nieznane')],
    ['11 methods', (o) => (o.methods = Array.from({ length: 11 }, (_, i) => ({ label: `m${i}`, cost: i })))],
  ];
  it.each(bad)('returns null for %s', (_name, mutate) => {
    const o = good() as Record<string, unknown>;
    mutate(o);
    expect(sanitizeShipping(o, HOME)).toBeNull();
  });

  it('accepts exactly 10 methods and boundary lengths', () => {
    const o = { ...good(), freeNote: 'x'.repeat(200), methods: Array.from({ length: 10 }, (_, i) => ({ label: 'x'.repeat(80), cost: i })) };
    expect(sanitizeShipping(o, HOME)).not.toBeNull();
  });

  it('returns null for non-objects', () => {
    for (const v of [null, undefined, 5, 'x', [], [good()]]) expect(sanitizeShipping(v, HOME)).toBeNull();
  });
});
