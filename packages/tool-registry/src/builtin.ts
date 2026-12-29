import { mkdir, open, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { type JsonObject, TufyError } from '@tufy/shared';
import { realPath } from '@tufy/permissions';
import { type Tool, type ToolContext, textResult } from './registry.ts';

const S = (properties: JsonObject, required: string[] = []): JsonObject => ({ type: 'object', properties, required, additionalProperties: false });
const at = (p: unknown, ctx: ToolContext) => {
  const s = String(p); if (!ctx.workspace && !path.isAbsolute(s)) throw new TufyError('bad_input', 'Use an absolute path');
  return realPath(path.resolve(ctx.workspace ?? '/', s));
};
export interface ShellRunner { (command: string, o: { cwd?: string; timeoutMs: number; signal: AbortSignal }): Promise<{ stdout: string; stderr: string; exitCode: number | null; timedOut: boolean }> }

/** Filesystem and shell tools. Paths are resolved through symlinks before the permission check and used in that resolved form. */
export function builtinTools(run: ShellRunner): Tool[] {
  const pathProp = { type: 'string', minLength: 1, description: 'Absolute, or relative to the workspace' };
  return [
    {
      id: 'fs_read', name: 'Read file', description: 'Reads a UTF-8 text file, up to 256 KB.', source: 'builtin', permission: { capability: 'fs.read', risk: 'low' }, inputSchema: S({ path: pathProp }, ['path']),
      permissions: (i, c) => [{ capability: 'fs.read', resource: at(i.path, c), summary: 'Read a file' }],
      async execute(i, c) {
        const f = await open(at(i.path, c), 'r');
        try { const b = Buffer.alloc(262_144); const { bytesRead } = await f.read(b, 0, b.length, 0); const { size } = await f.stat(); return textResult(b.toString('utf8', 0, bytesRead) + (size > bytesRead ? `\n[truncated, ${size} bytes in total]` : '')); } finally { await f.close(); }
      },
    },
    {
      id: 'fs_list', name: 'List folder', description: 'Lists the entries of a folder.', source: 'builtin', permission: { capability: 'fs.read', risk: 'low' }, inputSchema: S({ path: pathProp }, ['path']),
      permissions: (i, c) => [{ capability: 'fs.read', resource: at(i.path, c), summary: 'List a folder' }],
      async execute(i, c) { const e = await readdir(at(i.path, c), { withFileTypes: true }); return textResult(e.slice(0, 1000).map((d) => d.name + (d.isDirectory() ? '/' : '')).join('\n')); },
    },
    {
      id: 'fs_write', name: 'Write file', description: 'Creates or replaces a text file.', source: 'builtin', permission: { capability: 'fs.write', risk: 'medium' }, inputSchema: S({ path: pathProp, content: { type: 'string' } }, ['path', 'content']),
      async permissions(i, c) {
        const p = at(i.path, c); const old = await readFile(p, 'utf8').catch(() => undefined);
        return [{ capability: 'fs.write', resource: p, summary: old === undefined ? 'Create a file' : `Replace a file (${old.length} characters now)`, detail: String(i.content).slice(0, 4000) }];
      },
      async execute(i, c) { const p = at(i.path, c); await mkdir(path.dirname(p), { recursive: true }); await writeFile(p, String(i.content)); return textResult(`Wrote ${(await stat(p)).size} bytes to ${p}`); },
    },
    {
      id: 'terminal_run', name: 'Run command', description: 'Runs a shell command in the workspace and returns its output and exit code.', source: 'builtin', permission: { capability: 'terminal.exec', risk: 'medium' }, timeoutMs: 610_000,
      inputSchema: S({ command: { type: 'string', minLength: 1 }, timeoutSeconds: { type: 'integer', minimum: 1, maximum: 600 } }, ['command']),
      permissions: (i, c) => [{ capability: 'terminal.exec', resource: String(i.command), summary: 'Run a shell command', detail: c.workspace ? `In ${c.workspace}` : undefined }],
      async execute(i, c) {
        const r = await run(String(i.command), { cwd: c.workspace, timeoutMs: Number(i.timeoutSeconds ?? 120) * 1000, signal: c.signal });
        const text = [r.stdout, r.stderr && `[stderr]\n${r.stderr}`, r.timedOut ? '[timed out]' : `[exit code ${r.exitCode}]`].filter(Boolean).join('\n');
        return { ...textResult(text, r), isError: r.exitCode !== 0 };
      },
    },
  ];
}
