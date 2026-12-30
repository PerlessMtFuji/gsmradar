import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import pkg from '../../package.json';
import { draftFiles, draftProblems, switchProblems } from '../../scripts/publish-draft.mjs';
import { signedText } from '../../src/core/updateSignature';

// The key pair lives only for this run.
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const keys = [publicKey.export({ type: 'spki', format: 'der' }).toString('base64')];
const exe = Buffer.from('instalator');
const sha512 = createHash('sha512').update(exe).digest('base64');
const signature = (version = '1.2.3', hash = sha512): string => sign(null, signedText(version, hash), privateKey).toString('base64');
const MARK = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
const fuses = pkg.build.electronFuses;
/** A program with Electron's switches the way they sit in the exe: version, count, then one character each. */
const program = (switches: string, electron = '45.8.2'): Buffer =>
  Buffer.from(`kod ${MARK}\x01${String.fromCharCode(switches.length)}${switches} Chrome/1 Electron/${electron} kod`, 'latin1');
const GOOD = '010011000';
const latest = `version: 1.2.3\npath: GSMRadar-Setup-1.2.3.exe\nsha512: ${sha512}\ngsmradarSignature: ${signature()}\n`;
const ready = { version: '1.2.3', latest, exe, program: program(GOOD), fuses, electron: '45.8.2', keys, releases: [] as string[] };

describe('draftFiles', () => {
  it('names the three files an update needs', () => {
    expect(draftFiles('1.2.3')).toEqual(['GSMRadar-Setup-1.2.3.exe', 'GSMRadar-Setup-1.2.3.exe.blockmap', 'latest.yml']);
  });
});

describe('switchProblems', () => {
  it('has nothing against the switches the project asks for', () => {
    expect(switchProblems(program(GOOD), fuses)).toEqual([]);
  });
  it.each([
    [0, 'runAsNode'],
    [1, 'enableCookieEncryption'],
    [2, 'enableNodeOptionsEnvironmentVariable'],
    [3, 'enableNodeCliInspectArguments'],
    [4, 'enableEmbeddedAsarIntegrityValidation'],
    [5, 'onlyLoadAppFromAsar'],
    [7, 'grantFileProtocolExtraPrivileges'],
  ])('names switch %i when it is the other way round: %s', (at, name) => {
    const flipped = GOOD.slice(0, at) + (GOOD[at] === '1' ? '0' : '1') + GOOD.slice(at + 1);
    const problems = switchProblems(program(flipped), fuses);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(name);
  });
  it('trusts neither a program without the switches, nor a layout or a switch it does not know', () => {
    expect(switchProblems(Buffer.from('kod'), fuses)).toHaveLength(1);
    expect(switchProblems(Buffer.from(`${MARK}\x02\x09${GOOD}`, 'latin1'), fuses)).toHaveLength(1);
    expect(switchProblems(program('0100'), fuses)).toHaveLength(1);
    expect(switchProblems(program(GOOD), { ...fuses, cosNowego: true })[0]).toContain('cosNowego');
  });
});

describe('draftProblems', () => {
  it('has nothing against a fresh, signed build of a version not on GitHub yet', () => {
    expect(draftProblems({ ...ready, releases: ['v1.2.2'] })).toEqual([]);
  });
  it.each([
    ['a release or draft of this version is already there', { releases: ['v1.2.3'] }, 'v1.2.3'],
    ['latest.yml is of another version', { latest: latest.replaceAll('1.2.3', '1.2.2') }, 'latest.yml'],
    ['the program would wipe the saved logins', { program: program('000011000') }, 'enableCookieEncryption'],
    ['the program holds another Electron than the one checked', { program: program(GOOD, '45.5.0') }, 'Electron'],
    ['the installer is not the one latest.yml describes', { exe: Buffer.from('inny') }, 'instalator'],
    ['there is no signature', { latest: latest.replace(/gsmradarSignature.*\n/, '') }, 'podpis'],
    ['the signature is of another version', { latest: latest.replace(signature(), signature('1.2.2')) }, 'podpis'],
    ['the program knows no key', { keys: [] }, 'podpis'],
  ])('stops when %s', (_n, over, word) => {
    const problems = draftProblems({ ...ready, ...over });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(word);
  });
});
