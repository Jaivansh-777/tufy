import { spawnSync } from 'node:child_process';

const windows = process.platform === 'win32';
/** Spawn options that keep a child and everything it starts together, so `killGroup` reaches all of them. */
export const GROUP = { detached: !windows, windowsHide: true };
/** Stops a child started with GROUP and its descendants. Windows has no signals, so there it always ends them at once. */
export function killGroup(pid: number, sig: NodeJS.Signals = 'SIGKILL') {
  if (!windows) { process.kill(-pid, sig); return; }
  spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
}
/** Program and arguments that run one shell command. */
export const shellFor = (command: string): [string, string[]] => (windows ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]] : ['/bin/sh', ['-c', command]]);
export const defaultShell = () => (windows ? 'powershell.exe' : process.env.SHELL ?? '/bin/sh');
