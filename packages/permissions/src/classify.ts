import type { Risk } from '@tufy/shared';

const RULES: [RegExp, Risk, string][] = [
  [/\brm\s+(?:-\S+\s+)*-\S*[rRf]/, 'critical', 'deletes files recursively or by force'],
  [/\b(mkfs\S*|wipefs|fdisk|parted|sgdisk)\b/, 'critical', 'modifies disks or partitions'],
  [/\bdd\b.*\bof=/, 'critical', 'writes raw data to a device or file'],
  [/>\s*\/dev\/(sd|nvme|vd|mmcblk)/, 'critical', 'writes directly to a disk'],
  [/:\(\)\s*\{.*\};\s*:/, 'critical', 'is a fork bomb'],
  [/\b(remove-item|ri|del|erase|rd|rmdir)\b.*(\s-r\w*|\s-fo\w*|\s\/[sq]\b)/i, 'critical', 'deletes files recursively or by force'],
  [/\b(format-volume|clear-disk|initialize-disk|diskpart)\b|\bformat(\.com)?\s+[a-z]:/i, 'critical', 'erases a disk'],
  [/\b(iex|invoke-expression)\b/i, 'critical', 'runs dynamically built code'],
  [/\breg(\.exe)?\s+delete\b|\bstop-computer\b|\brestart-computer\b|-verb\s+runas\b/i, 'critical', 'changes the system'],
  [/\b(shutdown|reboot|poweroff|halt)\b/, 'critical', 'powers off or restarts the machine'],
  [/(curl|wget)\b[^|]*\|\s*(sudo\s+)?\S*(sh|bash|zsh|fish|python\d?|node|perl)\b/, 'critical', 'runs code straight from the network'],
  [/\b(sudo|doas|pkexec|su)\b/, 'critical', 'raises privileges'],
  [/\bfind\b.*(-delete|-exec\s+rm)\b/, 'critical', 'deletes files in bulk'],
  [/\b(shred|truncate)\b/, 'critical', 'destroys file contents'],
  [/\bgit\s+(\S+\s+)*push\b.*(--force\b|-f\b|--delete\b|\s\+\S)/, 'critical', 'rewrites or deletes remote git history'],
  [/\bgit\s+(\S+\s+)*(reset\s+--hard|clean\s+-\S*f|checkout\s+--\s|restore\b|branch\s+-D|stash\s+(drop|clear)|filter-branch)/, 'critical', 'discards local git work'],
  [/\b(drop|truncate)\s+(table|database|schema)\b/i, 'critical', 'destroys database contents'],
  [/\b(chmod|chown)\s+(-\S*R|--recursive)/, 'critical', 'changes permissions recursively'],
  [/\b(docker|podman)\s+(system\s+prune|volume\s+(rm|prune)|rm\s+-\S*f)/, 'critical', 'removes containers or volumes'],
  [/\b(kubectl|helm|terraform)\s+(delete|uninstall|destroy)\b/, 'critical', 'destroys infrastructure'],
  [/\b(killall|pkill)\b|\bkill\s+-(9|KILL)/, 'high', 'kills processes'],
  [/\bgit\s+(\S+\s+)*push\b/, 'high', 'publishes commits'],
  [/\b(npm|pnpm|yarn|cargo|twine)\s+publish\b/, 'high', 'publishes a package'],
  [/\b(ssh|scp|rsync|nc|ncat|socat)\b/, 'high', 'talks to another machine'],
  [/\b(crontab|systemctl|launchctl)\b/, 'high', 'changes services or schedules'],
  [/\b(remove-item|del|erase)\b/i, 'high', 'deletes files'],
  [/\brm\b|\bunlink\b/, 'high', 'deletes files'],
  [/\b(eval|exec)\b|\bbase64\s+(-d|--decode)/, 'high', 'runs dynamically built code'],
];

/** Best-effort risk rating of a shell command. A hint for the human, never proof that a command is safe. */
export function classifyCommand(command: string): { risk: Risk; reasons: string[] } {
  const reasons: string[] = []; let risk: Risk = 'medium';
  const order: Risk[] = ['low', 'medium', 'high', 'critical'];
  for (const [re, r, why] of RULES) if (re.test(command)) { reasons.push(`This command ${why}`); if (order.indexOf(r) > order.indexOf(risk)) risk = r; }
  return { risk, reasons };
}

/** Characters that let one command string do more than its first word suggests. */
export const hasShellControl = (command: string) => /[;&|<>`\n\r]|\$\(|\$\{/.test(command);
