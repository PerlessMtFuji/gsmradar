import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { shortenWarnings, withoutAddresses } from '../../src/main/warnings';

const before = process.listeners('warning');
beforeEach(() => void process.removeAllListeners('warning'));
afterEach(() => {
  process.removeAllListeners('warning');
  for (const listener of before) process.on('warning', listener);
  vi.restoreAllMocks();
});

it('says what happened in place of what Node writes, without the address', async () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const node = vi.fn();
  process.on('warning', node);
  shortenWarnings();
  process.emitWarning('Failed to load URL: https://sklep.pl/s?q=lcd with error: ERR_FAILED', 'electron');
  process.emitWarning('stare', { type: 'DeprecationWarning', code: 'DEP0001' });
  await vi.waitFor(() => expect(said.mock.calls).toEqual([['ostrzeżenie: electron: Failed to load URL: (adres) with error: ERR_FAILED'], ['ostrzeżenie: DeprecationWarning DEP0001: stare']]));
  expect(node).not.toHaveBeenCalled();
});

describe('withoutAddresses', () => {
  const MARKER = 'FRAZA';
  it.each([
    `https://sklep.pl/s?q=${MARKER}`,
    `'https://sklep.pl/s?q=${MARKER}'`,
    `"https://sklep.pl/o'neil ${MARKER}"`,
    `'https://sklep.pl/s?q=lcd ${MARKER} 13' (x)`,
    `(HTTPS://jan:haslo@sklep.pl:8443/ż,${MARKER};a#${MARKER})`,
    `<app://gsmradar/x?u=https://sklep.pl/${MARKER}>`,
    `https%3A%2F%2Fsklep.pl%2Fs%3Fq%3D${MARKER}`,
    `https%253a%252f%252fsklep.pl%252F${MARKER}`,
    `{"url":"https:\\/\\/sklep.pl\\/${MARKER}"}`,
    `/szukaj?q=${MARKER}`,
    `sklep.pl/szukaj?a&q=${MARKER} 13`,
    `https://sklep.pl/${MARKER} i https://sklep.pl/${MARKER}`,
  ])('cuts out %s', (address) => {
    const clean = withoutAddresses(`Error: awaria przy ${address}\n    at start (C:\\out\\main.js:1:2)`);
    expect(clean).not.toContain(MARKER);
    expect(clean).not.toMatch(/sklep|neil|haslo/);
    expect(clean).toContain('Error: awaria przy ');
    expect(clean).toContain('at start (C:\\out\\main.js:1:2)');
  });

  it('leaves a text without one as it is', () => {
    const text = "TypeError: Cannot read properties of undefined (reading 'x')\n    at start (C:\\out\\main.js:1:2)";
    expect(withoutAddresses(text)).toBe(text);
  });
});
