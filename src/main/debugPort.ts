/** Switches that let another program steer this one, and so read the logins from its sessions. */
const DEBUGGING = ['remote-debugging-port', 'remote-debugging-pipe'];

/**
 * Takes them off the command line. No fuse of Electron does that: they are Chromium's own. Call before the app is ready,
 * for that is when Chromium looks at them.
 */
export function refuseDebugging(commandLine: Pick<Electron.CommandLine, 'removeSwitch'>): void {
  for (const name of DEBUGGING) commandLine.removeSwitch(name);
}
