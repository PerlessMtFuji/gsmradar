import { describe, expect, it } from 'vitest';
import { diagnosticsPath, isStoreUrl, offerDestination, timeoutLogLine } from '../../src/core/diagnostics';

describe('diagnosticsPath', () => {
  it('names the file after the store and the local time', () => {
    expect(diagnosticsPath('C:\\d', 'gsmok', new Date(2026, 10, 26, 9, 5, 7))).toBe('C:\\d\\gsmok-20261126-090507.html');
  });
  it('does not double the separator when the folder ends with one', () => {
    expect(diagnosticsPath('C:\\d\\', 'gsmok', new Date(2026, 0, 2, 3, 4, 5))).toBe('C:\\d\\gsmok-20260102-030405.html');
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
  const base = { storeId: 'u-a-parts-shop', sent: 's23 bateria', requested: 'https://a-parts.shop/szukaj?q=s23%20bateria', timeoutMs: 15000 };
  const at = new Date(2026, 11, 11, 10, 54, 1);

  it('describes a page that never started loading', () => {
    expect(timeoutLogLine({ ...base, stage: 'start' }, at)).toBe(
      '2026-12-11 10:54:01 | u-a-parts-shop | „s23 bateria” | strona nie otworzyła się w 15 s | wysłano: https://a-parts.shop/szukaj?q=s23%20bateria\n',
    );
  });

  it('describes a page that opened but kept loading without results', () => {
    const line = timeoutLogLine({ ...base, stage: 'waiting', pageUrl: 'https://a-parts.shop/kategoria', htmlLength: 2048 }, at);
    expect(line).toBe(
      '2026-12-11 10:54:01 | u-a-parts-shop | „s23 bateria” | strona otwarta, ale po 15 s wciąż się ładowała, bez wyników i bez znaku „brak wyników” | wysłano: https://a-parts.shop/szukaj?q=s23%20bateria | otwarta: https://a-parts.shop/kategoria | rozmiar: 2048 znaków\n',
    );
  });

  it('says so when the open page could not be read', () => {
    expect(timeoutLogLine({ ...base, stage: 'waiting' }, at)).toContain('| strony nie dało się odczytać\n');
  });

  it('keeps one report on one line', () => {
    const line = timeoutLogLine({ ...base, sent: 'a\nb', stage: 'start' }, at);
    expect(line.trimEnd().split('\n')).toHaveLength(1);
  });
});

describe('offerDestination', () => {
  const home = 'https://magboss.pl/';
  it("sends the store's own offer to the browser or to the store window, as the user chose", () => {
    expect(offerDestination(home, 'https://magboss.pl/product/1', true)).toBe('browser');
    expect(offerDestination(home, 'https://magboss.pl/product/1', false)).toBe('window');
  });
  it.each(['https://evil.example/x', 'javascript:alert(1)', 'file:///c:/x', 'ms-settings:privacy', 'not a url'])(
    'opens nothing for %s, wherever offers open',
    (url) => {
      expect(offerDestination(home, url, true)).toBeNull();
      expect(offerDestination(home, url, false)).toBeNull();
    },
  );
});
