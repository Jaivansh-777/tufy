import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

/** Resolves symlinks for the longest existing prefix, so a new file inside a linked directory is still judged by its real location. */
export function realPath(p: string): string {
  let cur = path.resolve(p); const tail: string[] = [];
  for (;;) {
    try { return path.join(realpathSync(cur), ...tail); } catch {
      const parent = path.dirname(cur); if (parent === cur) return path.resolve(p);
      tail.unshift(path.basename(cur)); cur = parent;
    }
  }
}
export const isInside = (child: string, root: string) => {
  const rel = path.relative(realPath(root), realPath(child));
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
};

const SENSITIVE = ['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker/config.json', '.netrc', '.npmrc', '.pypirc', '.git-credentials',
  '.config/gcloud', '.config/gh', '.config/tufy', '.local/share/tufy', '.local/share/keyrings', '.local/share/kwalletd', '.mozilla',
  '.config/google-chrome', '.config/chromium', '.claude/.credentials.json', '.codex/auth.json', '.local/share/opencode/auth.json', '.password-store'];

/** Locations no agent may read or write, whatever the rules say. */
export function isSensitivePath(p: string): boolean {
  const real = realPath(p); const home = realPath(homedir());
  return SENSITIVE.some((s) => isInside(real, path.join(home, s))) || ['/etc/shadow', '/etc/sudoers', '/proc', '/sys', '/dev'].some((s) => isInside(real, s));
}
