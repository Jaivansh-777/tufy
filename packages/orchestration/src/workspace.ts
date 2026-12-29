import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { FileRef } from '@tufy/shared';

const SKIP = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', 'out', 'build', 'target', '.next', '.cache']);
const LIMIT = 20_000;
export type Snapshot = Map<string, string> | undefined;

/** Size and mtime of every file. Undefined when the folder is too large to track honestly. */
export async function snapshot(root: string): Promise<Snapshot> {
  const files = new Map<string, string>(); const stack = [root];
  while (stack.length) {
    const dir = stack.pop()!; const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP.has(e.name)) stack.push(p); }
      else if (e.isFile()) { const s = await stat(p).catch(() => undefined); if (s) files.set(p, `${s.size}:${s.mtimeMs}`); if (files.size > LIMIT) return undefined; }
    }
  }
  return files;
}
export async function hashFile(p: string): Promise<string | undefined> {
  const h = createHash('sha256'); try { for await (const c of createReadStream(p)) h.update(c as Buffer); return h.digest('hex'); } catch { return undefined; }
}
export async function changes(before: Snapshot, after: Snapshot): Promise<FileRef[] | undefined> {
  if (!before || !after) return undefined; const out: FileRef[] = [];
  for (const [p, v] of after) if (before.get(p) !== v) out.push({ path: p, change: before.has(p) ? 'modified' : 'added' });
  for (const p of before.keys()) if (!after.has(p)) out.push({ path: p, change: 'deleted' });
  return Promise.all(out.slice(0, 500).map(async (f) => (f.change === 'deleted' ? f : { ...f, sha256: await hashFile(f.path) })));
}
/** Files whose content no longer matches what the earlier task left behind. */
export async function drift(files: FileRef[]): Promise<string[]> {
  const r = await Promise.all(files.map(async (f) => ((await hashFile(f.path)) === f.sha256 ? undefined : f.path))); return r.filter((x): x is string => !!x);
}
export const overlaps = (a: string, b: string) => { const inside = (x: string, y: string) => { const r = path.relative(y, x); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); }; return inside(a, b) || inside(b, a); };
