import { describe, expect, it } from 'vitest';
import { diagnosticsPath, isStoreUrl } from '../../src/core/diagnostics';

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
