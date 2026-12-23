import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { cookiesEncrypted, draftFiles, draftProblems } from '../../scripts/publish-draft.mjs';

const exe = Buffer.from('instalator');
const sha512 = createHash('sha512').update(exe).digest('base64');
/** A program with Electron's switches the way they sit in the exe: version, count, then one character each. */
const program = (switches: string): Buffer => Buffer.from(`kod dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX\x01${String.fromCharCode(switches.length)}${switches} kod`, 'latin1');
const ready = { version: '1.2.3', latest: `version: 1.2.3\npath: GSMRadar-Setup-1.2.3.exe\nsha512: ${sha512}\n`, exe, program: program('111100011'), releases: [] as string[] };

describe('draftFiles', () => {
  it('names the three files an update needs', () => {
    expect(draftFiles('1.2.3')).toEqual(['GSMRadar-Setup-1.2.3.exe', 'GSMRadar-Setup-1.2.3.exe.blockmap', 'latest.yml']);
  });
});

describe('cookiesEncrypted', () => {
  it('reads the second switch', () => {
    expect(cookiesEncrypted(program('010000000'))).toBe(true);
    expect(cookiesEncrypted(program('101111111'))).toBe(false);
  });
  it('does not take a program without the switches, or with a layout it does not know, for encrypted', () => {
    expect(cookiesEncrypted(Buffer.from('kod'))).toBe(false);
    expect(cookiesEncrypted(Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX\x02\x0911111', 'latin1'))).toBe(false);
  });
});

describe('draftProblems', () => {
  it('has nothing against a fresh build of a version not on GitHub yet', () => {
    expect(draftProblems({ ...ready, releases: ['v1.2.2'] })).toEqual([]);
  });
  it.each([
    ['a release or draft of this version is already there', { releases: ['v1.2.3'] }, 'v1.2.3'],
    ['latest.yml is of another version', { latest: ready.latest.replaceAll('1.2.3', '1.2.2') }, 'latest.yml'],
    ['the program would wipe the saved logins', { program: program('101100011') }, 'szyfrowania'],
    ['the installer is not the one latest.yml describes', { exe: Buffer.from('inny') }, 'instalator'],
  ])('stops when %s', (_n, over, word) => {
    const problems = draftProblems({ ...ready, ...over });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(word);
  });
});
