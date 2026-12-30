import { expect, it, vi } from 'vitest';
import { refuseDebugging } from '../../src/main/debugPort';

it('takes both of Chromium\'s ways to be steered by another program off the command line', () => {
  const removeSwitch = vi.fn();
  refuseDebugging({ removeSwitch });
  expect(removeSwitch.mock.calls).toEqual([['remote-debugging-port'], ['remote-debugging-pipe']]);
});
