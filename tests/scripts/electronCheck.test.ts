import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { describe, expect, it } from 'vitest';
import pkg from '../../package.json';
import { checkFuses, linesWithAddress, listedScenarios, whereItStood } from '../../scripts/electron-check.mjs';

describe('checkFuses', () => {
  it("sets the release's own switches", () => {
    expect(checkFuses(pkg.build.electronFuses)).toEqual({
      version: FuseVersion.V1,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
    });
    expect(checkFuses({ runAsNode: false, grantFileProtocolExtraPrivileges: false })).toEqual({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.GrantFileProtocolExtraPrivileges]: false,
    });
  });

  it('leaves out the ones that only an app.asar can meet', () => {
    expect(checkFuses({ onlyLoadAppFromAsar: true, enableEmbeddedAsarIntegrityValidation: true })).toEqual({ version: FuseVersion.V1 });
  });

  it('refuses a switch it does not know', () => {
    expect(() => checkFuses({ enableCookieEncrypton: true })).toThrow('enableCookieEncrypton');
  });
});

describe('listedScenarios', () => {
  it('takes the names, and which of them begin as version 1.0.1, out of all the program wrote', () => {
    const output = 'odnosnik\r\nmigracja-1.0.1 od-1.0.1\n[1234:ERROR] coś z Chromium\n\n';
    expect([...listedScenarios(output)]).toEqual([['odnosnik', false], ['migracja-1.0.1', true]]);
  });
});

it('finds the lines that give away an address', () => {
  const line = '(node:1) electron: Failed to load URL: https://sklep.test/szukaj?q=lcd with error: ERR_FAILED';
  expect(linesWithAddress(`[1:ERROR:gpu.cc(2)] coś z Chromium\r\n${line}\r\nostrzeżenie: electron\n`)).toEqual([line]);
  expect(linesWithAddress('')).toEqual([]);
});

describe('whereItStood', () => {
  it('takes the steps out of the output and names the last ones', () => {
    const output = 'krok: start 1\nkrok: okno\nbłąd strony\r\nkrok: przycisk „Dalej”\r\nkrok: skrypt: 1 + 1\n';
    expect(whereItStood(output)).toEqual({ text: 'błąd strony', at: 'przycisk „Dalej” → skrypt: 1 + 1' });
  });

  it('says so when the program did not get to any', () => {
    expect(whereItStood('')).toEqual({ text: '', at: 'przed startem' });
  });
});
