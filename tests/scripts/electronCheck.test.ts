import { FuseV1Options, FuseVersion } from '@electron/fuses';
import { describe, expect, it } from 'vitest';
import pkg from '../../package.json';
import { checkFuses } from '../../scripts/electron-check.mjs';

describe('checkFuses', () => {
  it("sets the release's own switches", () => {
    expect(checkFuses(pkg.build.electronFuses)).toEqual({ version: FuseVersion.V1, [FuseV1Options.EnableCookieEncryption]: true });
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
