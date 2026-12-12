import { describe, expect, it } from 'vitest';
import { classifyQuality, detectColors, COLOR_FAMILIES, COLOR_LABELS, QUALITY_BADGES, QUALITY_LABELS } from '../../src/shared/classify';
import type { ColorFamily, Quality } from '../../src/shared/types';

const quality: [string, Quality][] = [
  // oryginal
  ['LCD SAMSUNG SM-A526 SM-A525 A52 BLACK ORYGINALNY', 'oryginal'],
  ['KLAPKA BATERII  SAMSUNG SM-A556B A55 5G BLACK ORY', 'oryginal'],
  ['KLAPKA BATERII N920 N9200 NOTE 5 BLACK ORG', 'oryginal'],
  ['KLAPKA BATERII SAMSUNG G7105 BLACK ori', 'oryginal'],
  ['KLAPKA BATERII SAMSUNG G991 S21 5G VIOLET ORYGINAŁ', 'oryginal'],
  ['KLAPKA BATERII / OBUDOWA SAMSUNG G990 GALAXY S21 FE SZARY Z SZYBKĄ KAMERY GH82-26156A ORYGINAŁ SERVICE PACK', 'oryginal'],
  ['KLAPKA BATERII SAMSUNG G925 EDGE WHITE GH82-09602B', 'oryginal'],
  ['XT2401-1 MODUŁ LCD peach fuzz 5D68C24470 5D68C24485 MOTOROLA EDGE 50 ULTRA', 'oryginal'],
  ['WYŚWIETLACZ LCD DO APPLE IPHONE 13 661-21988 ORYGINAŁ SERVICE PACK', 'oryginal'],
  ['Oryginalna Klapka baterii Samsung SM-G998 Galaxy S21 Ultra - czarna', 'oryginal'],
  ['OLED Assembly For iPhone 13 (Genuine OEM)', 'oryginal'],
  ["Display soft 'Genuine' on >iOS18 (Service Pack), For iPhone 13", 'oryginal'],
  ['Display (Original) - Black, Motorola Moto G52', 'oryginal'],
  ['Back Cover Glass With Camera Lens For Samsung Galaxy S21 5G (Service Pack) (Phantom Gray)', 'oryginal'],
  // uzywany — wygrywa z każdym znacznikiem oryginału
  ['Oryginalna Klapka baterii Samsung SM-G998 Galaxy S21 Ultra - czarna (Demontaż) Grade A', 'uzywany'],
  ['KLAPKA BATERII SAMSUNG G991 S21 5G GREY DEMONTAŻ', 'uzywany'],
  ['WYŚWIETLACZ LCD DO APPLE IPHONE 13 ORYGINAŁ DEMONTOWANY', 'uzywany'],
  ['LCD SAMSUNG A52 A52S + RAMKA BLACK ODNOWIONY', 'uzywany'],
  ['Oryginalny Wyświetlacz LCD + Ekran dotykowy iPhone 13 (Wymieniona szyba) - Programowalny', 'uzywany'],
  ['OLED Assembly For iPhone 13 (Refurbished)', 'uzywany'],
  ['Display soft (Refurbished), For iPhone 13', 'uzywany'],
  ['OUTLET KLAPKA BATERII SAMSUNG G996 GALAXY S21 PLUS CZERWONY GH82-24505G ORYGINAŁ SERVICE PACK', 'uzywany'],
  ['Oryginalny Wyświetlacz LCD + Ekran Dotykowy Samsung SM-A556 Galaxy A55 Żółty (Assembled)', 'uzywany'],
  // zamiennik — w tym pułapki ze słowem „oryginalny"
  ['WYŚWIETLACZ LCD DO APPLE IPHONE 13 OLED SOFT FHD ORYGINALNY NOTCH IC MOVABLE', 'zamiennik'],
  ['Wyświetlacz LCD + Ekran dotykowy iPhone 8 / SE 2020 biały (org material)', 'zamiennik'],
  ['LCD IPHONE 13 2021 BLACK INCELL FHD', 'zamiennik'],
  ['LCD IPHONE 13 2021 BLACK SOFT OLED', 'zamiennik'],
  ['Wyświetlacz LCD + Ekran dotykowy iPhone 13 JK Incell', 'zamiennik'],
  ['LCD Assembly For iPhone 13 (Aftermarket: AQ7 / Incell)', 'zamiennik'],
  ['Display excl. frame (Compatible), For Motorola G52', 'zamiennik'],
  ['Klapka baterii Samsung SM-G991 Galaxy S21 szara BEZ LOGO', 'zamiennik'],
  ['Back Cover Glass With Camera Lens For Samsung Galaxy S21 5G (No Logo) (Aftermarket Plus) (Phantom Gray)', 'zamiennik'],
  ['Display Moshi (In-cell FHD), For iPhone 13', 'zamiennik'],
  ['BATERIA SAMSUNG A520 J530 EB-BA520ABE PREMIUM', 'zamiennik'],
  ['Display Non-OEM, For iPhone 13', 'zamiennik'],
  ['Display OEM Quality, For iPhone 13', 'zamiennik'],
  ['Display (Non OEM) For iPhone 13', 'zamiennik'],
  // bez słowa oznaczającego oryginał = zamiennik
  ['GŁOŚNIK SAMSUNG A320 A520', 'zamiennik'],
  ['Taśma montażowa LCD iPhone 13 mini', 'zamiennik'],
  ['Wyświetlacz Samsung Galaxy S23', 'zamiennik'],
  ['LCD iPhone 13 OEM', 'oryginal'],
  ['Oryginalna płytka USB S23', 'oryginal'],
  ['Bateria ORG A52', 'oryginal'],
  ['Genuine battery', 'oryginal'],
  ['Taśma GH82-12345A', 'oryginal'],
  ['LCD OEM quality', 'zamiennik'],
  ['non OEM', 'zamiennik'],
  ['Oryginalny wyświetlacz demontaż', 'uzywany'],
  ['Oryginalna Płytka USB Samsung Galaxy S23 używana', 'uzywany'],
  ['Bateria iPhone 13 używany oryginał', 'uzywany'],
  ['OLED Assembly For iPhone 13 (Used) Genuine', 'uzywany'],
  ['Display iPhone 13 (Pulled) Original', 'uzywany'],
];

const colors: [string, ColorFamily[]][] = [
  ['LCD SAMSUNG SM-A528 A52S 5G GREEN MINT ORYGINALNY', ['zielony']],
  ['KLAPKA BATERII / OBUDOWA SAMSUNG G998 GALAXY S21 ULTRA TYTANOWY SZARY GH82-24499C', ['szary']],
  ['KLAPKA BATERII / OBUDOWA SAMSUNG G996 GALAXY S21 PLUS FIOLET GH82-24505B', ['fioletowy']],
  ['KLAPKA BATERII / OBUDOWA SAMSUNG G998 GALAXY S21 ULTRA BRĄZ GH82-24499E', ['brazowy']],
  ['KLAPKA BATERII / OBUDOWA SAMSUNG G998 GALAXY S21 ULTRA GRANAT GH82-24499D', ['niebieski']],
  ['Oryginalna Klapka baterii Samsung SM-G991 Galaxy S21 - różowa (Demontaż) Grade A', ['rozowy']],
  ['Back Cover Glass With Camera Lens For Samsung Galaxy S21 Ultra (Service Pack) (Phantom Silver)', ['srebrny']],
  ['Display (Original) - Black, Motorola Moto G52', ['czarny']],
  ['KLAPKA BATERII SAMSUNG G925 EDGE GOLD', ['zloty']],
  ['EDGE 70 FUSION MODUŁ LCD błękitny 5D68C32060 MOTOROLA', ['niebieski']],
  ['Oryginalny Wyświetlacz LCD + Ekran Dotykowy Samsung SM-A556 Galaxy A55 Żółty (Assembled)', ['zolty']],
  ['Back Camera Lens With Bezel Ring For Samsung Galaxy S21 FE 5G (Graphite)', ['czarny']],
  ['Back Camera Lens With Bezel Ring For Samsung Galaxy S21 FE 5G (Lavender)', ['fioletowy']],
  ['Bateria Xiaomi Redmi Note 8', []], // „red" tylko jako cały token
  ['XT2401-1 MODUŁ LCD peach fuzz 5D68C24470 MOTOROLA', []], // nazwy marketingowe spoza słownika
  ['LCD IPHONE 13 PRO MAX 2021 INCELL FHD DECODE 120Hz', []],
];

describe('classifyQuality', () => {
  it.each(quality)('%s -> %s', (title, expected) => {
    expect(classifyQuality(title)).toBe(expected);
  });
});

describe('detectColors', () => {
  it.each(colors)('%s -> %j', (title, expected) => {
    expect(detectColors(title)).toEqual(expected);
  });
  it('returns several colours once each, in COLOR_FAMILIES order', () => {
    expect(detectColors('Klapka white black czarna biala')).toEqual(['czarny', 'bialy']);
  });
});

describe('labels', () => {
  it('has a label for every quality and colour', () => {
    expect(Object.keys(QUALITY_LABELS).sort()).toEqual(['oryginal', 'uzywany', 'zamiennik']);
    expect(Object.keys(QUALITY_BADGES).sort()).toEqual(['oryginal', 'uzywany', 'zamiennik']);
    for (const c of COLOR_FAMILIES) expect(COLOR_LABELS[c]).toBeTruthy();
    expect(COLOR_LABELS.zolty).toBe('żółty');
  });
});
