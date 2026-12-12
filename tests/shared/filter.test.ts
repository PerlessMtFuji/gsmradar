import { describe, expect, it } from 'vitest';
import lexicon from '../../resources/lexicon.default.json';
import { createMatcher } from '../../src/shared/filter';
import { buildPhoneIndex } from '../../src/shared/phones';
import { withPartWords } from '../../src/shared/partWords';

const m = (q: string, t: string) => createMatcher(q, lexicon)(t);

describe('createMatcher', () => {
  it('matches through a synonym', () => {
    expect(m('lcd iphone 13', 'Wyświetlacz iPhone 13 Incell')).toBe(true);
  });
  it('hides a variant the query did not ask for', () => {
    expect(m('lcd iphone 13', 'LCD iPhone 13 Pro Max')).toBe(false);
  });
  it('hides a longer variant than the one asked for', () => {
    expect(m('iphone 13 pro', 'LCD iPhone 13 Pro Max')).toBe(false);
  });
  it('keeps the exact variant asked for', () => {
    expect(m('iphone 13 pro', 'LCD iPhone 13 Pro')).toBe(true);
  });
  it('matches model numbers as whole words', () => {
    expect(m('iphone 13', 'Bateria iPhone 130')).toBe(false);
  });
  it('keeps a multi-model title when one listed model fits', () => {
    expect(m('lcd iphone 13', 'LCD iPhone 13 / 13 Pro')).toBe(true);
  });
  it('keeps a multi-model title for the variant it lists', () => {
    expect(m('lcd iphone 13 pro', 'LCD iPhone 13 / 13 Pro')).toBe(true);
  });
  it('hides a multi-model title that lacks the asked variant', () => {
    expect(m('lcd iphone 13 mini', 'LCD iPhone 13 / 13 Pro')).toBe(false);
  });
  it('matches a single word against a multi-word synonym in the title', () => {
    expect(m('klapka s21', 'Back cover Samsung S21 czarna')).toBe(true);
  });
  it('matches a multi-word query phrase against its synonym', () => {
    expect(m('obudowa tylna s21', 'Klapka Samsung S21')).toBe(true);
  });
  it('treats 5g as a variant', () => {
    expect(m('bateria a52', 'Akumulator Samsung A52 5G')).toBe(false);
  });
  it('keeps 5g when asked for', () => {
    expect(m('bateria a52 5g', 'Akumulator Samsung A52 5G')).toBe(true);
  });
  it('requires every query word', () => {
    expect(m('lcd iphone 13', 'Etui iPhone 13')).toBe(false);
  });
  it('tells S21 from S21+', () => {
    expect(m('lcd s21', 'LCD Samsung Galaxy S21+ G996')).toBe(false);
    expect(m('lcd s21+', 'LCD Samsung Galaxy S21+ G996')).toBe(true);
  });
  it('does not take a screen size for a model number', () => {
    expect(m('lcd iphone 6', 'LCD iPhone 13 6.1"')).toBe(false);
    expect(m('lcd iphone 7', 'LCD iPhone 13 Pro Max 6,7 cala')).toBe(false);
  });
  it('does not judge variants when the query names no model', () => {
    expect(m('bateria', 'Bateria iPhone 13 Pro')).toBe(true);
    expect(m('lcd', 'LCD Samsung A52 5G')).toBe(true);
  });
  it('reads "4G/5G" as two variants of the same model', () => {
    expect(m('lcd a52 5g', 'LCD Samsung A52 4G/5G')).toBe(true);
    expect(m('lcd a52 4g', 'LCD Samsung A52 4G/5G')).toBe(true);
    expect(m('lcd a52', 'LCD Samsung A52 4G/5G')).toBe(false);
  });
  it('reads "13 Pro / Pro Max" as two variants of the same model', () => {
    expect(m('lcd iphone 13 pro max', 'LCD iPhone 13 Pro / Pro Max')).toBe(true);
    expect(m('lcd iphone 13', 'LCD iPhone 13 Pro / Pro Max')).toBe(false);
  });
  it('lets everything through for an empty query', () => {
    expect(m('', 'cokolwiek')).toBe(true);
  });
});

describe('"usb" in the query', () => {
  const matches = createMatcher('s23 usb', withPartWords({ synonyms: [], variants: ['plus', 'ultra', 'fe'] }));

  it.each(['Złącze ładowania Samsung Galaxy S23', 'Gniazdo ładowania S23', 'Charging port Galaxy S23', 'Płytka USB S23'])(
    'matches the charging port however the title names it: %s',
    (title) => expect(matches(title)).toBe(true),
  );

  it.each(['Złącze ładowania Galaxy S23 Ultra', 'Płytka USB Galaxy S23+', 'Bateria Galaxy S23'])(
    'still hides another variant or another part: %s',
    (title) => expect(matches(title)).toBe(false),
  );
});

describe('"moto" and "motorola" in the query', () => {
  const lex = withPartWords({ synonyms: [], variants: ['pro', 'plus', 'neo'] });
  const moto = createMatcher('moto edge 70 fusion lcd', lex);
  const motorola = createMatcher('motorola g54 lcd', lex);

  // Titles as the stores wrote them for "moto edge 70 fusion lcd".
  it.each([
    'LCD MOTOROLA EDGE 70 FUSION 2026 BLACK ORYGINALNY',
    'Oryginalny Wyświetlacz LCD + Ekran Dotykowy Motorola Edge 70 Fusion Niebieski (XT2605)',
    'WYŚWIETLACZ LCD DO MOTOROLA EDGE 70 FUSION Z RAMKĄ CZARNY 5D68C32061 5D68C32056 ORYGINAŁ SERVICE PACK',
    'WYŚWIETLACZ LCD DO MOTOROLA MOTO EDGE 70 FUSION BIAŁY Z RAMKĄ 5D68C32063 ORYGINAŁ SERVICE PACK',
    'Wyświetlacz z ramką do Motorola Edge 70 Fusion Oryginał Czarny',
    'Wyświetlacz OLED do Motorola Edge 70 Fusion Czarny',
  ])('"moto" finds a title that says only "Motorola": %s', (title) => expect(moto(title)).toBe(true));

  it('"motorola" finds a title that says only "Moto"', () => {
    expect(motorola('Wyświetlacz LCD Moto G54')).toBe(true);
  });

  it.each([
    'WYŚWIETLACZ LCD DO MOTOROLA MOTO EDGE 50 FUSION Z RAMKĄ NIEBIESKI ORYGINAŁ SERVICE PACK',
    'Wyświetlacz LCD Motorola Edge 70 Pro',
    'Bateria Motorola Edge 70 Fusion',
    'Wyświetlacz LCD Samsung Edge 70 Fusion',
  ])('still hides another model, variant, part or maker: %s', (title) => expect(moto(title)).toBe(false));
});

describe('createMatcher with the phone base', () => {
  const phones = buildPhoneIndex([
    ['Samsung Galaxy S23', ['SM-S911B']],
    ['Samsung Galaxy S23+', ['SM-S916B']],
    ['Samsung Galaxy S22 5G', []],
    ['Samsung Galaxy A14', ['SM-A145F']],
    ['Samsung Galaxy A14 5G', ['SM-A146B']],
    ['Samsung Galaxy A52', ['SM-A525F']],
    ['Oppo A52', ['CPH2061']],
  ]);
  const full = withPartWords(lexicon);
  const mp = (q: string, t: string, lex = full) => createMatcher(q, lex, phones)(t);

  it('reads a model code in the title as the model it names', () => {
    expect(mp('s23 usb', 'Złącze ładowania SM-S911B')).toBe(true);
  });
  it('hides a code naming another variant of the model', () => {
    expect(mp('s23 usb', 'Złącze ładowania SM-S916B')).toBe(false);
  });
  it('keeps a code naming the variant asked for', () => {
    expect(mp('s23 plus usb', 'Złącze ładowania SM-S916B')).toBe(true);
  });
  it('keeps a title whose codes name several models when one fits', () => {
    expect(mp('s23 usb', 'Złącze ładowania SM-S911B / SM-S916B')).toBe(true);
  });
  it('ignores 5G on a model that has no separate 5G version', () => {
    expect(mp('s23 usb', 'Złącze ładowania S23 5G')).toBe(true);
  });
  it('still hides another variant next to a false 5G', () => {
    expect(mp('s23 usb', 'Złącze ładowania S23 Ultra 5G')).toBe(false);
  });
  it('does not require a false 5G from the query in the title', () => {
    expect(mp('s23 5g usb', 'Złącze ładowania S23')).toBe(true);
  });
  it('ignores 5G that is part of the only known name of the model', () => {
    expect(mp('s22 bateria', 'Bateria Galaxy S22 5G')).toBe(true);
  });
  it('keeps 5G as a variant when the model exists with and without it', () => {
    expect(mp('a14 bateria', 'Bateria A14 5G')).toBe(false);
  });
  it('hides a code naming the 5G version of a model paired with a plain one', () => {
    expect(mp('a14 bateria', 'Bateria SM-A146B')).toBe(false);
  });
  it('keeps a code naming the 5G version asked for', () => {
    expect(mp('a14 5g bateria', 'Bateria SM-A146B')).toBe(true);
  });
  it('keeps codes of every phone sharing the model word: Oppo', () => {
    expect(mp('a52 bateria', 'Bateria CPH2061')).toBe(true);
  });
  it('keeps codes of every phone sharing the model word: Samsung', () => {
    expect(mp('a52 bateria', 'Bateria SM-A525F')).toBe(true);
  });
  it('finds the maker word of the query in the name a code adds', () => {
    expect(mp('oppo a52 bateria', 'Bateria CPH2061')).toBe(true);
  });
  it('hides a code naming another maker than the query', () => {
    expect(mp('oppo a52 bateria', 'Bateria SM-A525F')).toBe(false);
  });
  it('lets a title with a code through a query without a model word', () => {
    expect(mp('bateria', 'Bateria SM-S916B')).toBe(true);
  });
  it('keeps 5G as a variant for a model the base does not know', () => {
    expect(mp('x99 bateria', 'Bateria X99 5G')).toBe(false);
  });
  it('changes nothing when the user removed 5g and 4g from the variants', () => {
    const noNetwork = withPartWords({ ...lexicon, variants: lexicon.variants.filter((v) => v !== '5g' && v !== '4g') });
    expect(mp('s23 usb', 'Złącze ładowania S23 5G', noNetwork)).toBe(true);
  });
  it('does not make lte a variant', () => {
    expect(mp('s23 usb', 'Złącze ładowania S23 LTE')).toBe(true);
  });
  it('does not make lte a variant of a model with a network pair', () => {
    expect(mp('a14 bateria', 'Bateria A14 LTE')).toBe(true);
  });
  it('does not treat 5g as a variant for a user who removed it, on a model with a network pair', () => {
    const noNetwork = withPartWords({ ...lexicon, variants: lexicon.variants.filter((v) => v !== '5g' && v !== '4g') });
    expect(mp('a14 bateria', 'Bateria A14 5G', noNetwork)).toBe(true);
  });
  it('behaves as without the base where the base has nothing to say', () => {
    for (const [q, t] of [
      ['a14 bateria', 'Bateria A14 5G'],
      ['x99 bateria', 'Bateria X99 5G'],
      ['bateria', 'Bateria SM-S916B'],
    ] as const) {
      expect(mp(q, t)).toBe(createMatcher(q, full)(t));
    }
  });
});
