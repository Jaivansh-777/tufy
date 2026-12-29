import { type ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process';
import { constants, accessSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import {
  type AdapterInfo, type AgentCapabilities, type AgentCapability, type AgentConfig, type AgentEvent, type AgentHealth, type AgentState,
  type Logger, type Risk, AGENT_CAPABILITIES, Emitter, TufyError, UnsupportedOperationError, childEnv, errorMessage,
} from '@tufy/shared';
import { GROUP, killGroup } from '@tufy/shared/process';

export interface AuthorizeRequest { capability: string; resource: string; summary: string; detail?: string; risk: Risk }

/** What the control plane offers an adapter. Adapters reach nothing else. */
export interface AgentHost {
  log: Logger;
  /** Asks the permission engine. False means denied. */
  authorize(req: AuthorizeRequest, signal?: AbortSignal): Promise<boolean>;
  /** Expands `secret:<name>` values. */
  resolveEnv(env: Record<string, string>): Promise<Record<string, string>>;
  /** Tufy's own MCP endpoint, scoped to this agent. Absent when the agent may not use it. */
  mcp?: { name: string; url: string; headers: Record<string, string> };
}

export interface AgentTask { prompt: string; cwd: string; access: 'read' | 'write'; signal: AbortSignal }
export interface AgentOutcome { status: 'completed' | 'interrupted'; text: string }

/** Failure raised by an agent. `transient` failures may be retried by the orchestrator. */
export class AgentError extends TufyError {
  readonly transient: boolean;
  constructor(message: string, transient = false) { super('agent_error', message); this.transient = transient; }
}

/** The contract every adapter implements. */
export interface AgentAdapter {
  readonly onEvent: Emitter<AgentEvent>;
  readonly onState: Emitter<{ state: AgentState; error?: string }>;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  sendTask(task: AgentTask): Promise<AgentOutcome>;
  getStatus(): { state: AgentState; error?: string };
  /** Recent normalised output, newest last. */
  getOutput(limit?: number): AgentEvent[];
  interrupt(): Promise<void>;
  getCapabilities(): AgentCapabilities;
  getHealth(): Promise<AgentHealth>;
  /** Gets ready for a task that is likely to come soon. */
  prepare(): Promise<void>;
  getModels(): { models: { id: string; name: string }[]; current?: string };
}

export interface AdapterFactory {
  kind: string; preset: string; label: string; description: string; defaults: Partial<AgentConfig>; note?: string;
  detect(): Promise<Pick<AdapterInfo, 'installed' | 'version' | 'path'>>;
  create(config: AgentConfig, host: AgentHost): AgentAdapter;
}

export function capabilities(supported: Partial<Record<AgentCapability, string | true>>, why: Partial<Record<AgentCapability, string>> = {}): AgentCapabilities {
  return Object.fromEntries(AGENT_CAPABILITIES.map((c) => {
    const s = supported[c];
    return [c, s ? { supported: true, ...(s === true ? {} : { detail: s }) } : { supported: false, detail: why[c] ?? 'Not offered by this agent' }];
  })) as AgentCapabilities;
}

const OUTPUT_LIMIT = 2000;

export abstract class BaseAdapter implements AgentAdapter {
  readonly onEvent = new Emitter<AgentEvent>();
  readonly onState = new Emitter<{ state: AgentState; error?: string }>();
  protected readonly config: AgentConfig; protected readonly host: AgentHost;
  #state: AgentState = 'disconnected'; #error: string | undefined; #output: AgentEvent[] = []; #text = '';

  constructor(config: AgentConfig, host: AgentHost) { this.config = config; this.host = host; }

  protected abstract doConnect(): Promise<void>;
  protected abstract doDisconnect(): Promise<void>;
  protected abstract runTask(task: AgentTask): Promise<AgentOutcome['status']>;
  protected abstract doInterrupt(): Promise<void>;
  abstract getCapabilities(): AgentCapabilities;
  abstract getHealth(): Promise<AgentHealth>;
  /** Gets ready for a task that is likely to come soon. */
  prepare(): Promise<void> { return Promise.resolve(); }
  getModels(): { models: { id: string; name: string }[]; current?: string } { return { models: [], current: this.config.model }; }

  getStatus() { return { state: this.#state, error: this.#error }; }
  getOutput(limit = 200) { return this.#output.slice(-limit); }

  async connect() {
    if (this.#state === 'idle' || this.#state === 'busy' || this.#state === 'connecting') return;
    this.setState('connecting');
    try { await this.doConnect(); this.setState('idle'); } catch (e) { await this.doDisconnect().catch(() => {}); this.setState('error', errorMessage(e)); throw e; }
  }
  async disconnect() { await this.doDisconnect(); this.setState('disconnected'); }

  async sendTask(task: AgentTask): Promise<AgentOutcome> {
    if (this.#state === 'busy') throw new AgentError('The agent is already working on a task');
    if (this.#state !== 'idle') await this.connect();
    if (task.signal.aborted) return { status: 'interrupted', text: '' };
    this.#text = ''; this.setState('busy');
    const onAbort = () => void this.doInterrupt().catch((e) => this.host.log.warn('interrupt failed', { error: errorMessage(e) }));
    task.signal.addEventListener('abort', onAbort, { once: true });
    try {
      const status = await this.runTask(task);
      if (this.getStatus().state === 'busy') this.setState('idle');
      return { status: task.signal.aborted ? 'interrupted' : status, text: this.#text };
    } catch (e) {
      if (this.getStatus().state === 'busy') this.setState('idle');
      if (task.signal.aborted) return { status: 'interrupted', text: this.#text };
      throw e;
    } finally { task.signal.removeEventListener('abort', onAbort); }
  }

  async interrupt() {
    if (!this.getCapabilities().interrupt.supported) throw new UnsupportedOperationError('Interrupt', this.getCapabilities().interrupt.detail ?? '');
    if (this.#state === 'busy') await this.doInterrupt();
  }

  protected emit(e: AgentEvent) {
    if (e.type === 'text') this.#text += e.text;
    this.#output.push(e); if (this.#output.length > OUTPUT_LIMIT) this.#output.splice(0, this.#output.length - OUTPUT_LIMIT);
    this.onEvent.emit(e);
  }
  /** Final answers are usually the text after the last tool call. */
  protected resetText() { if (this.#text && !this.#text.endsWith('\n')) this.#text += '\n'; }
  protected setState(state: AgentState, error?: string) { this.#state = state; this.#error = error; this.onState.emit({ state, error }); }
}

// ---------------------------------------------------------------- child processes

export function findExecutable(command: string): string | undefined {
  const candidates = command.includes('/') ? [path.resolve(command)] : (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, command));
  // On Windows only real programs count. Batch wrappers (.cmd) cannot be started safely without a shell.
  if (process.platform === 'win32') { const own = command.includes('\\') ? [command] : candidates; return own.flatMap((c) => (/\.exe$/i.test(c) ? [c] : [`${c}.exe`])).find((c) => existsSync(c)); }
  return candidates.find((c) => { try { accessSync(c, constants.X_OK); return true; } catch { return false; } });
}
export async function detectCli(command: string, versionArgs = ['--version']): Promise<Pick<AdapterInfo, 'installed' | 'version' | 'path'>> {
  const p = findExecutable(command); if (!p) return { installed: false };
  const version = await new Promise<string | undefined>((resolve) => execFile(p, versionArgs, { timeout: 10_000, env: childEnv() }, (e, out) => resolve(e ? undefined : out.trim().split('\n')[0]?.slice(0, 80))));
  return { installed: true, path: p, version };
}
export async function cliHealth(command: string, alive: boolean, note = ''): Promise<AgentHealth> {
  const d = await detectCli(command);
  if (!d.installed) return { ok: false, checkedAt: Date.now(), detail: `${command} was not found on PATH` };
  return { ok: alive, checkedAt: Date.now(), version: d.version, detail: alive ? note || 'Ready' : 'Installed, not connected' };
}

/** A child speaking newline-delimited JSON. Killing it reaches its whole process group. */
export class JsonLineProcess {
  readonly onMessage = new Emitter<Record<string, unknown>>();
  readonly onExit = new Emitter<{ code: number | null; signal: string | null; stderr: string }>();
  #child: ChildProcessWithoutNullStreams; #stderr = ''; #exited = false;

  constructor(command: string, args: string[], o: { cwd: string; env: Record<string, string>; onNoise?: (line: string) => void }) {
    const child = spawn(command, args, { cwd: o.cwd, env: o.env, ...GROUP, stdio: ['pipe', 'pipe', 'pipe'] });
    this.#child = child;
    child.stdin.on('error', () => {});
    child.stderr.setEncoding('utf8').on('data', (d: string) => { this.#stderr = (this.#stderr + d).slice(-4000); });
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (!line.trim()) return;
      let msg: unknown; try { msg = JSON.parse(line); } catch { o.onNoise?.(line); return; }
      if (msg && typeof msg === 'object' && !Array.isArray(msg)) this.onMessage.emit(msg as Record<string, unknown>);
    });
    const exit = (code: number | null, signal: string | null) => { if (this.#exited) return; this.#exited = true; this.onExit.emit({ code, signal, stderr: this.#stderr.trim() }); };
    child.on('error', (e) => { this.#stderr += errorMessage(e); exit(null, null); });
    child.on('close', exit);
  }
  get alive() { return !this.#exited; }
  get stderr() { return this.#stderr.trim(); }
  send(msg: unknown) { if (this.alive) this.#child.stdin.write(JSON.stringify(msg) + '\n'); }
  end(input?: string) { this.#child.stdin.end(input); }
  signal(sig: NodeJS.Signals) { if (this.alive && this.#child.pid) { try { killGroup(this.#child.pid, sig); } catch { /* already gone */ } } }
  async stop(graceMs = 1500) {
    if (!this.alive) return;
    const gone = new Promise<void>((r) => { this.onExit.on(() => r()); });
    this.signal('SIGTERM'); const t = setTimeout(() => this.signal('SIGKILL'), graceMs);
    await gone; clearTimeout(t);
  }
}

/** Child environment for an agent: only the credentials its adapter names, plus what the user configured. */
export async function agentEnv(config: AgentConfig, host: AgentHost, passEnv: string[] = []) {
  const pass = Object.fromEntries(passEnv.flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
  return childEnv({ ...pass, ...(await host.resolveEnv(config.env ?? {})) });
}
