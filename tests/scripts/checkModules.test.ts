import { describe, expect, it } from 'vitest';
import pkg from '../../package.json';
import { moduleProblems } from '../../scripts/check-modules.mjs';

const lock = { '': {}, 'node_modules/electron': { version: '45.8.2' }, 'node_modules/tar': { version: '8.2.3' }, 'node_modules/mac': { version: '1.0.0', optional: true } };
const installed = { 'node_modules/electron': { version: '45.8.2' }, 'node_modules/tar': { version: '8.2.3' } };

describe('moduleProblems', () => {
  it('has nothing against what the lock says, without the packages of other systems', () => {
    expect(moduleProblems({ lock, installed, electron: '45.8.2' })).toEqual([]);
  });
  it.each([
    ['another version', { installed: { ...installed, 'node_modules/tar': { version: '7.5.23' } } }, 'tar'],
    ['a missing package', { installed: { 'node_modules/electron': { version: '45.8.2' } } }, 'tar'],
    ['a package the lock does not know', { installed: { ...installed, 'node_modules/obcy': { version: '1.0.0' } } }, 'obcy'],
    ['an Electron program left from before', { electron: '45.5.0' }, '45.5.0'],
  ])('names %s', (_n, over, word) => {
    const problems = moduleProblems({ lock, installed, electron: '45.8.2', ...over });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(word);
  });
});

describe('the scripts that build', () => {
  it('build only from the packages of the lock', () => {
    expect(pkg.scripts.dist).toMatch(/^node scripts\/check-modules\.mjs && /);
  });
  it('release only after every check, from a clean install, signed', () => {
    expect(pkg.scripts.release.split(' && ')).toEqual([
      'node scripts/check-release.mjs',
      'npm ci',
      'npm run typecheck',
      'npm run audit:gate',
      'npm test',
      'npm run check:electron',
      'npm run dist',
      'node scripts/sign-release.mjs',
      'node scripts/publish-draft.mjs',
    ]);
  });
});
