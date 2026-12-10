import { describe, expect, it } from 'vitest';
import { adapters } from '../../src/adapters';
import { sanitizeShipping } from '../../src/shared/shipping';

describe('built-in stores shipping', () => {
  it.each(adapters.filter((a) => a.shipping))('$id: shipping passes sanitizeShipping unchanged', (a) => {
    expect(sanitizeShipping(a.shipping, a.homeUrl)).toEqual(a.shipping);
  });

  it('only the stores whose public page gives complete data have shipping', () => {
    const withShipping = adapters.filter((a) => a.shipping).map((a) => a.id).sort();
    expect(withShipping).toEqual(['gsmok', 'marcell']);
    for (const id of ['magboss', 'ccsonline', 'mobilesentrix', 'mobileparts']) {
      expect(adapters.find((a) => a.id === id)?.shipping, id).toBeUndefined();
    }
  });
});
