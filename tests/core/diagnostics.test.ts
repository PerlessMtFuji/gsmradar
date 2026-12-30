import { describe, expect, it } from 'vitest';
import { diagnosticsPath, isOldPage, isReport, isStoreUrl, keptLog, spareReports, timeoutLogLine } from '../../src/core/diagnostics';

describe('diagnosticsPath', () => {
  it('names the file after the store and the local time', () => {
    expect(diagnosticsPath('C:\\d', 'gsmok', new Date(2026, 10, 26, 9, 5, 7))).toBe('C:\\d\\gsmok-20261126-090507.json');
  });
  it('does not double the separator when the folder ends with one', () => {
    expect(diagnosticsPath('C:\\d\\', 'gsmok', new Date(2026, 0, 2, 3, 4, 5))).toBe('C:\\d\\gsmok-20260102-030405.json');
  });
});

describe('isOldPage', () => {
  it('knows whole pages the program saved up to 1.0.2, and takes no other file for one', () => {
    expect(['gsmok-20261126-090507.html', 'u-a-parts-shop-20261126-090507.html'].every(isOldPage)).toBe(true);
    expect(['gsmok-20261126-090507.json', 'faktura.html', 'Gsmok-20261126-090507.html', '../gsmok-20261126-090507.html', 'przekroczenia-czasu.log'].some(isOldPage)).toBe(false);
  });
});

describe('isStoreUrl', () => {
  it('accepts pages of the store itself, with or without www', () => {
    expect(isStoreUrl('https://www.mobilesentrix.eu/', 'https://www.mobilesentrix.eu/lcd-13')).toBe(true);
    expect(isStoreUrl('https://www.mobilesentrix.eu/', 'https://mobilesentrix.eu/lcd-13')).toBe(true);
    expect(isStoreUrl('https://gsmok.pl/', 'https://b2b.gsmok.pl/x')).toBe(true);
  });
  it('rejects other sites, look-alike hosts and non-web addresses', () => {
    expect(isStoreUrl('https://gsmok.pl/', 'https://evil.example/gsmok.pl')).toBe(false);
    expect(isStoreUrl('https://gsmok.pl/', 'https://notgsmok.pl/')).toBe(false);
    expect(isStoreUrl('https://gsmok.pl/', 'file:///C:/Windows/win.ini')).toBe(false);
    expect(isStoreUrl('https://gsmok.pl/', 'javascript:alert(1)')).toBe(false);
    expect(isStoreUrl('https://gsmok.pl/', 'not a url')).toBe(false);
  });
});

describe('timeoutLogLine', () => {
  const base = { storeId: 'u-a-parts-shop', timeoutMs: 15000 };
  const at = new Date(2026, 11, 11, 10, 54, 1);

  it('describes a page that never started loading', () => {
    expect(timeoutLogLine({ ...base, stage: 'start' }, at)).toBe('2026-12-11 10:54:01 | u-a-parts-shop | strona nie otworzyła się w 15 s\n');
  });

  it('describes a page that opened but kept loading without results', () => {
    const opened = '2026-12-11 10:54:01 | u-a-parts-shop | strona otwarta, ale po 15 s wciąż się ładowała, bez wyników i bez znaku „brak wyników”';
    expect(timeoutLogLine({ ...base, stage: 'waiting', onStore: true, htmlLength: 2048 }, at)).toBe(`${opened} | w hurtowni: tak | rozmiar: 2048 znaków\n`);
    expect(timeoutLogLine({ ...base, stage: 'waiting', onStore: false, htmlLength: 0 }, at)).toBe(`${opened} | w hurtowni: nie | rozmiar: 0 znaków\n`);
  });

  it('says so when the open page could not be read', () => {
    expect(timeoutLogLine({ ...base, stage: 'waiting' }, at)).toContain('| strony nie dało się odczytać\n');
  });
});

describe('keptLog', () => {
  it('keeps the last 500 lines', () => {
    const lines = Array.from({ length: 620 }, (_, i) => `linia ${i}\n`);
    expect(keptLog(lines.join(''))).toBe(lines.slice(120).join(''));
  });
  it('drops the lines of older versions, which hold a phrase and addresses', () => {
    const old = '2026-12-11 10:54:01 | gsmok | „s23 bateria” | strona nie otworzyła się w 15 s | wysłano: https://gsmok.pl/?q=s23\r\n';
    expect(keptLog(`${old}nowa\n${old}`)).toBe('nowa\n');
    expect(keptLog(old)).toBe('');
  });
});

describe('saved reports', () => {
  it('are known by the names the program gives, those of older versions too', () => {
    for (const name of ['gsmok-20261126-090507.html', 'u-a-parts-shop-20261126-090507.json']) expect(isReport(name)).toBe(true);
    for (const name of ['faktura.html', 'gsmok-20261126.json', 'gsmok-20261126-090507.txt', 'gsmok-20261126-090507.json.bak', '-20261126-090507.json', 'Kopia gsmok-20261126-090507.json', 'przekroczenia-czasu.log'])
      expect(isReport(name)).toBe(false);
  });
  it('beyond the given number are to go, the oldest first, whatever their store', () => {
    const names = ['b-20261201-000000.json', 'a-20261203-000000.json', 'c-20261202-235959.html', 'faktura.html'];
    expect(spareReports(names, 2)).toEqual(['b-20261201-000000.json']);
    expect(spareReports(names, 3)).toEqual([]);
    expect(spareReports(names, 0)).toHaveLength(3);
  });
});
