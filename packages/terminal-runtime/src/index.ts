import { readlinkSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import * as pty from 'node-pty';
import { type TerminalInfo, Emitter, TufyError, childEnv, newId } from '@tufy/shared';
import { defaultShell, killGroup } from '@tufy/shared/process';

const SCROLLBACK = 400_000;

export interface CreateTerminal { command?: string; args?: string[]; cwd?: string; title?: string; cols?: number; rows?: number; owner?: string; env?: Record<string, string> }
interface Session { info: TerminalInfo; proc?: pty.IPty; buffer: string; offset: number }

/** Owns every PTY. A PTY merges stdout and stderr by design; use `execCommand` when they must stay separate. */
export class TerminalManager {
  readonly onData = new Emitter<{ id: string; data: string; offset: number }>();
  readonly onChange = new Emitter<TerminalInfo>();
  readonly onRemoved = new Emitter<string>();
  #sessions = new Map<string, Session>();

  list(): TerminalInfo[] { return [...this.#sessions.values()].map((s) => this.#fresh(s)); }

  create(o: CreateTerminal): TerminalInfo {
    const cwd = path.resolve(o.cwd ?? homedir());
    if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw new TufyError('bad_cwd', `Folder does not exist: ${cwd}`);
    const command = o.command ?? defaultShell(); const args = o.args ?? [];
    const cols = o.cols ?? 100, rows = o.rows ?? 30;
    const proc = pty.spawn(command, args, { name: 'xterm-256color', cwd, cols, rows, env: childEnv({ TERM: 'xterm-256color', COLORTERM: 'truecolor', ...o.env }, { keepCredentials: (o.owner ?? 'user') === 'user' }) });
    const info: TerminalInfo = { id: newId('term'), title: o.title ?? path.basename(command), command, args, cwd, pid: proc.pid, status: 'running', owner: o.owner ?? 'user', createdAt: Date.now(), cols, rows };
    const s: Session = { info, proc, buffer: '', offset: 0 };
    this.#sessions.set(info.id, s);
    proc.onData((data) => { this.#append(s, data); this.onData.emit({ id: info.id, data, offset: s.offset }); });
    proc.onExit(({ exitCode, signal }) => {
      s.info = { ...s.info, status: 'exited', exitCode, signal: signal || undefined, pid: undefined }; s.proc = undefined; this.onChange.emit(s.info);
    });
    this.onChange.emit(info);
    return info;
  }

  /** Brings back a closed session as read-only history. The process itself cannot be revived. */
  restore(info: TerminalInfo, buffer: string) {
    this.#sessions.set(info.id, { info: { ...info, status: info.status === 'running' ? 'restored' : info.status, pid: undefined }, buffer, offset: buffer.length });
  }

  snapshot(id: string) { const s = this.#get(id); return { data: s.buffer, offset: s.offset }; }
  write(id: string, data: string) { this.#live(id).write(data); }
  resize(id: string, cols: number, rows: number) {
    const s = this.#get(id); s.info = { ...s.info, cols, rows }; s.proc?.resize(Math.max(2, cols), Math.max(1, rows));
  }
  interrupt(id: string) { this.#live(id).write('\x03'); }

  async close(id: string) {
    const s = this.#get(id); await this.#kill(s); this.#sessions.delete(id); this.onRemoved.emit(id);
  }
  async closeAll() { await Promise.all([...this.#sessions.values()].map((s) => this.#kill(s))); }
  async killOwnedByAgents() { await Promise.all([...this.#sessions.values()].filter((s) => s.info.owner !== 'user').map((s) => this.#kill(s))); }

  async #kill(s: Session) {
    const proc = s.proc; if (!proc) return;
    const gone = new Promise<void>((r) => { proc.onExit(() => r()); });
    // The PTY child leads its own process group, so this reaches its descendants too.
    const kill = (sig: NodeJS.Signals) => { try { killGroup(proc.pid, sig); } catch { try { proc.kill(sig); } catch { /* already gone */ } } };
    kill('SIGHUP'); kill('SIGTERM');
    const t = setTimeout(() => kill('SIGKILL'), 1500);
    await gone; clearTimeout(t);
  }
  #append(s: Session, data: string) { s.buffer = (s.buffer + data).slice(-SCROLLBACK); s.offset += data.length; }
  #get(id: string) { const s = this.#sessions.get(id); if (!s) throw new TufyError('not_found', 'Terminal not found'); return s; }
  #live(id: string) { const p = this.#get(id).proc; if (!p) throw new TufyError('exited', 'This terminal has exited'); return p; }
  #fresh(s: Session) {
    if (s.proc && process.platform === 'linux') { try { s.info.cwd = readlinkSync(`/proc/${s.proc.pid}/cwd`); } catch { /* raced with exit */ } }
    return s.info;
  }
}

export * from './exec.ts';
