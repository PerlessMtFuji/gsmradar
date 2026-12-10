import { describe, expect, it } from 'vitest';
import { effectiveShipping, sanitizeShipping, shippingBadge, type ShippingInfo } from '../../src/shared/shipping';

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

const info = (o: Partial<ShippingInfo> = {}): ShippingInfo => ({
  currency: 'PLN', vat: 'brutto', freeFrom: 100, methods: [{ label: 'Paczkomat InPost', cost: 9.99 }, { label: 'Kurier', cost: 14.5 }],
  checkedAt: '2026-12-10', sourceUrl: 'https://www.sklep.pl/dostawa', ...o,
});
const price = (amount: number | null, vatMode: 'netto' | 'brutto' | 'nieznane' = 'brutto', currency: 'PLN' | 'EUR' = 'PLN') => ({ amount, currency, vatMode });

describe('effectiveShipping', () => {
  const o = { freeFrom: 200, cost: 15, setAt: '2026-11-01' };
  it('is null with neither info nor override', () => {
    expect(effectiveShipping(undefined, undefined, 'PLN')).toBeNull();
  });
  it('returns the info untouched without an override', () => {
    expect(effectiveShipping(info(), undefined, 'PLN')).toEqual(info());
  });
  it('builds data from an override alone', () => {
    expect(effectiveShipping(undefined, o, 'PLN')).toEqual({
      currency: 'PLN', vat: 'brutto', freeFrom: 200, methods: [{ label: 'wysyłka', cost: 15 }], checkedAt: '2026-11-01', sourceUrl: '',
    });
  });
  it('replaces threshold and methods, keeps sourceUrl, and drops the store\'s note about a threshold the user replaced', () => {
    expect(effectiveShipping(info({ freeNote: 'min. 2 produkty' }), o, 'PLN')).toEqual({
      currency: 'PLN', vat: 'brutto', freeFrom: 200, methods: [{ label: 'wysyłka', cost: 15 }],
      checkedAt: '2026-11-01', sourceUrl: 'https://www.sklep.pl/dostawa',
    });
    const badge = shippingBadge(price(250), effectiveShipping(info({ freeNote: 'od 59 zł: InPost' }), { ...o, freeFrom: 200 }, 'PLN'), 'brutto');
    expect(badge?.text).toBe('wysyłka gratis');
    expect(badge?.tooltip.split('\n')[0]).toBe('Darmowa dostawa od 200 zł brutto');
  });
  it('null freeFrom in the override means no threshold', () => {
    expect(effectiveShipping(info(), { ...o, freeFrom: null }, 'PLN')?.freeFrom).toBeUndefined();
  });
  it('uses the store currency for an override', () => {
    expect(effectiveShipping(undefined, o, 'EUR')?.currency).toBe('EUR');
  });
});

describe('shippingBadge', () => {
  it('is null without data', () => {
    expect(shippingBadge(price(50), null, 'brutto')).toBeNull();
  });
  it('is null when currencies differ', () => {
    expect(shippingBadge(price(50, 'brutto', 'EUR'), info(), 'brutto')).toBeNull();
  });
  it('is free at or above the threshold, equal included', () => {
    expect(shippingBadge(price(100), info(), 'brutto')).toMatchObject({ kind: 'free', text: 'wysyłka gratis' });
    expect(shippingBadge(price(130), info(), 'brutto')).toMatchObject({ kind: 'free' });
  });
  it('marks free shipping with an asterisk when there is a note', () => {
    expect(shippingBadge(price(130), info({ freeNote: 'min. 2 produkty' }), 'brutto')?.text).toBe('wysyłka gratis*');
  });
  it('shows the cheapest method below the threshold', () => {
    expect(shippingBadge(price(50), info(), 'brutto')).toMatchObject({ kind: 'cost', text: '+9,99 zł wysyłka' });
  });
  it('shows cost without a threshold', () => {
    expect(shippingBadge(price(5000), info({ freeFrom: undefined }), 'brutto')).toMatchObject({ kind: 'cost', text: '+9,99 zł wysyłka' });
  });
  it('drops ",00" from whole amounts', () => {
    expect(shippingBadge(price(50), info({ methods: [{ label: 'x', cost: 12 }] }), 'brutto')?.text).toBe('+12 zł wysyłka');
  });
  it('converts the cost to compareVat and marks it with a tilde', () => {
    // 10 netto -> 12.30 brutto
    expect(shippingBadge(price(50), info({ vat: 'netto', methods: [{ label: 'x', cost: 10 }] }), 'brutto')?.text).toBe('+≈12,30 zł wysyłka');
  });
  it('compares netto threshold with a brutto price after conversion', () => {
    const i = info({ vat: 'netto', freeFrom: 250 }); // 250 netto = 307.50 brutto
    expect(shippingBadge(price(290, 'brutto'), i, 'brutto')?.kind).toBe('cost');
    expect(shippingBadge(price(310, 'brutto'), i, 'brutto')?.kind).toBe('free');
  });
  it('compares a netto price with a brutto threshold after conversion (gsmok.pl)', () => {
    const i = info({ vat: 'brutto', freeFrom: 59, methods: [{ label: 'InPost', cost: 12.3 }] });
    // 47 netto = 57,81 brutto; 48 netto = 59,04 brutto
    expect(shippingBadge(price(47, 'netto'), i, 'netto')).toMatchObject({ kind: 'cost', text: '+≈10 zł wysyłka' });
    expect(shippingBadge(price(48, 'netto'), i, 'netto')).toMatchObject({ kind: 'free', text: 'wysyłka gratis' });
  });
  it('converts EUR amounts by VAT like any other, keeping the currency', () => {
    const i = info({ currency: 'EUR', vat: 'netto', freeFrom: undefined, methods: [{ label: 'DHL', cost: 7.3 }] });
    expect(shippingBadge(price(50, 'brutto', 'EUR'), i, 'brutto')?.text).toBe('+≈8,98 € wysyłka');
  });
  it('compares a netto EUR price with the user\'s brutto EUR threshold after conversion (mobilesentrix.eu)', () => {
    const entry = effectiveShipping(undefined, { freeFrom: 500, cost: 15, setAt: '2026-12-10' }, 'EUR');
    // 450 netto = 553,50 brutto
    expect(shippingBadge(price(450, 'netto', 'EUR'), entry, 'netto')).toMatchObject({ kind: 'free', text: 'wysyłka gratis' });
    expect(shippingBadge(price(400, 'netto', 'EUR'), entry, 'netto')?.text).toBe('+≈12,20 € wysyłka');
  });
  it('is an info badge without a price amount', () => {
    expect(shippingBadge(price(null), info({ freeFrom: 150 }), 'brutto')).toMatchObject({ kind: 'info', text: 'wysyłka 9,99 zł · gratis od 150 zł' });
  });
  it('omits the threshold part when there is none', () => {
    expect(shippingBadge(price(null), info({ freeFrom: undefined }), 'brutto')?.text).toBe('wysyłka 9,99 zł');
  });
  it('treats an unknown vat mode as no price', () => {
    expect(shippingBadge(price(500, 'nieznane'), info(), 'brutto')).toMatchObject({ kind: 'info', text: 'wysyłka 9,99 zł · gratis od 100 zł' });
  });
  it('converts both amounts in an info badge, with a tilde each', () => {
    const i = info({ vat: 'netto', freeFrom: 100, methods: [{ label: 'x', cost: 10 }] });
    expect(shippingBadge(price(null), i, 'brutto')?.text).toBe('wysyłka ≈12,30 zł · gratis od ≈123 zł');
  });
  it('converts and marks EUR info amounts like any other', () => {
    const i = info({ currency: 'EUR', vat: 'netto', freeFrom: 100, methods: [{ label: 'x', cost: 7.3 }] });
    expect(shippingBadge(price(null, 'brutto', 'EUR'), i, 'brutto')?.text).toBe('wysyłka ≈8,98 € · gratis od ≈123 €');
  });
  it('writes the tooltip with threshold, methods and check date', () => {
    const b = shippingBadge(price(50), info({ freeNote: 'min. 2 produkty' }), 'brutto');
    expect(b?.tooltip).toBe(
      'Darmowa dostawa od 100 zł brutto (min. 2 produkty)\nPaczkomat InPost: 9,99 zł brutto\nKurier: 14,50 zł brutto\nSprawdzono: 2026-12-10',
    );
  });
  it('leaves the threshold line out of the tooltip when there is none', () => {
    expect(shippingBadge(price(50), info({ freeFrom: undefined, vat: 'netto' }), 'brutto')?.tooltip.split('\n')[0]).toBe('Paczkomat InPost: 9,99 zł netto');
  });
});
