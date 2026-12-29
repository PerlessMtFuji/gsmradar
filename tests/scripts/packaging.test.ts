import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import pkg from '../../package.json';

const nsh = readFileSync('scripts/installer.nsh', 'utf8');
/** The instructions of the uninstall macro, without the wording of its messages. */
const uninstall = (/!macro customUnInstall\r?\n([\s\S]*?)!macroend/.exec(nsh)?.[1] ?? '')
  .split(/\r?\n/)
  .map((l) => l.trim().replace(/^(MessageBox \S+) ".*"/, '$1'))
  .filter(Boolean);

describe('the installed program', () => {
  // Never turn this off again: a program without it wipes every cookie saved with it.
  it('keeps cookies encrypted on disk', () => {
    expect(pkg.build).toHaveProperty('electronFuses.enableCookieEncryption', true);
  });
  it('has only the Electron features it needs, and runs nothing but its own app.asar', () => {
    expect(pkg.build.electronFuses).toEqual({
      enableCookieEncryption: true,
      runAsNode: false,
      enableNodeOptionsEnvironmentVariable: false,
      enableNodeCliInspectArguments: false,
      enableEmbeddedAsarIntegrityValidation: true,
      onlyLoadAppFromAsar: true,
      grantFileProtocolExtraPrivileges: false,
    });
  });
});

// A step missing here deletes the logins of somebody who said no, so the whole macro is spelled out.
describe('uninstalling', () => {
  it('deletes the data only outside an update and only after a yes; without anybody to ask it keeps them', () => {
    expect(uninstall).toEqual([
      '${ifNot} ${isUpdated}',
      'MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 /SD IDNO IDNO keepData',
      'RMDir /r "$APPDATA\\${APP_PACKAGE_NAME}"',
      '${if} ${FileExists} "$APPDATA\\${APP_PACKAGE_NAME}\\*.*"',
      'MessageBox MB_OK|MB_ICONEXCLAMATION /SD IDOK',
      '${endIf}',
      'keepData:',
      '${endIf}',
    ]);
  });
  it('has no other way to delete them', () => {
    expect(pkg.build.nsis).not.toHaveProperty('deleteAppDataOnUninstall');
    expect(nsh.match(/^\s*(RMDir|Delete)\b/gm)).toHaveLength(1);
  });
});
