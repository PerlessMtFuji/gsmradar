import { describe, expect, it } from 'vitest';
import { releaseProblems } from '../../scripts/check-release.mjs';

const ready = { version: '1.0.0', usageUrl: 'https://gsmradar-licznik.example.workers.dev/', dirty: false, tag: 'v1.0.0', keys: ['klucz'] };

describe('releaseProblems', () => {
  it('has nothing against a tagged, committed version with the counter set', () => {
    expect(releaseProblems(ready)).toEqual([]);
  });
  it.each([
    ['no address of the counter', { usageUrl: '' }, 'USAGE_URL'],
    ['an address without https', { usageUrl: 'http://licznik.example/' }, 'USAGE_URL'],
    ['uncommitted changes', { dirty: true }, 'niezacommitowane'],
    ['a version with a suffix', { version: '1.0.0-beta.1', tag: 'v1.0.0-beta.1' }, '1.0.0-beta.1'],
    ['no key to check updates with', { keys: [] }, 'npm run klucz'],
    ['no tag', { tag: null }, 'v1.0.0'],
    ['the tag of another version', { tag: 'v0.9.0' }, 'v1.0.0'],
  ])('stops on %s, with one message', (_n, over, word) => {
    const problems = releaseProblems({ ...ready, ...over });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(word);
  });
  it('names every problem at once', () => {
    expect(releaseProblems({ version: '1.0', usageUrl: '', dirty: true, tag: null, keys: [] })).toHaveLength(5);
  });
});
