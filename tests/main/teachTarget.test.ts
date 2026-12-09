import { describe, expect, it } from 'vitest';
import { teachTargetOf, wizardIsFor } from '../../src/main/teachTarget';

describe('teachTargetOf', () => {
  it('is the store being taught again, and nothing for a new store', () => {
    expect(teachTargetOf({ kind: 'reteach', id: 'u-nowa-pl' })).toBe('u-nowa-pl');
    expect(teachTargetOf({ kind: 'new' })).toBeUndefined();
  });
});

describe('wizardIsFor', () => {
  it('matches only the store the open wizard re-teaches', () => {
    expect(wizardIsFor('u-nowa-pl', 'u-nowa-pl')).toBe(true);
    expect(wizardIsFor('u-nowa-pl', 'u-inna-pl')).toBe(false);
    // A wizard adding a new store is never closed by removing another one.
    expect(wizardIsFor(undefined, 'u-nowa-pl')).toBe(false);
  });
});
