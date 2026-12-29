import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { shortenWarnings } from '../../src/main/warnings';

const before = process.listeners('warning');
beforeEach(() => void process.removeAllListeners('warning'));
afterEach(() => {
  process.removeAllListeners('warning');
  for (const listener of before) process.on('warning', listener);
  vi.restoreAllMocks();
});

it('says that there was a warning and which, in place of what Node writes, and never what it was about', async () => {
  const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const node = vi.fn();
  process.on('warning', node);
  shortenWarnings();
  process.emitWarning('Failed to load URL: https://sklep.pl/s?q=lcd with error: ERR_FAILED', 'electron');
  process.emitWarning('stare', { type: 'DeprecationWarning', code: 'DEP0001' });
  await vi.waitFor(() => expect(said.mock.calls).toEqual([['ostrzeżenie: electron'], ['ostrzeżenie: DeprecationWarning DEP0001']]));
  expect(node).not.toHaveBeenCalled();
});
