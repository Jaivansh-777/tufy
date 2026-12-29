import { spawn as spawnChild } from 'node:child_process';
import { childEnv } from '@tufy/shared';
import { GROUP, killGroup } from '@tufy/shared/process';

export interface ExecResult { stdout: string; stderr: string; exitCode: number | null; signal: string | null; timedOut: boolean }

/** Runs argv without a shell, keeping stdout and stderr apart, and kills the whole process group on timeout or abort. */
export function execCommand(command: string, args: string[], o: { cwd?: string; env?: Record<string, string>; timeoutMs?: number; signal?: AbortSignal; stdin?: string; maxBytes?: number } = {}): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawnChild(command, args, { cwd: o.cwd, env: o.env ?? childEnv(), ...GROUP, stdio: ['pipe', 'pipe', 'pipe'] });
    const max = o.maxBytes ?? 200_000; let stdout = '', stderr = '', timedOut = false;
    const kill = () => { try { killGroup(child.pid!); } catch { /* already gone */ } };
    const timer = setTimeout(() => { timedOut = true; kill(); }, o.timeoutMs ?? 60_000);
    o.signal?.addEventListener('abort', kill, { once: true });
    if (o.signal?.aborted) kill();
    child.stdout.setEncoding('utf8').on('data', (d: string) => { if (stdout.length < max) stdout = (stdout + d).slice(0, max); });
    child.stderr.setEncoding('utf8').on('data', (d: string) => { if (stderr.length < max) stderr = (stderr + d).slice(0, max); });
    child.stdin.on('error', () => {}); child.stdin.end(o.stdin ?? '');
    const done = () => { clearTimeout(timer); o.signal?.removeEventListener('abort', kill); };
    child.on('error', (e) => { done(); reject(e); });
    child.on('close', (exitCode, signal) => { done(); resolve({ stdout, stderr, exitCode, signal, timedOut }); });
  });
}
