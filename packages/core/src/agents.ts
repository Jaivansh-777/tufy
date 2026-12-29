import { randomBytes } from 'node:crypto';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { type AdapterFactory, type AgentAdapter, type AgentHost, type AgentTask, capabilities } from '@tufy/agent-runtime';
import type { PermissionEngine } from '@tufy/permissions';
import { type AdapterInfo, type AgentConfig, type AgentEvent, type AgentHealth, type AgentSnapshot, type Logger, type Task, Emitter, TufyError, PermissionDeniedError, errorMessage, newId } from '@tufy/shared';
import type { Store } from './store.ts';

interface Live { config: AgentConfig; adapter?: AgentAdapter; health?: AgentHealth; error?: string; task?: Task; off: (() => void)[]; mcpToken?: string }
export interface AgentsDeps { store: Store; engine: PermissionEngine; log: Logger; factories: AdapterFactory[]; resolveEnv(v: Record<string, string>): Record<string, string>; mcpUrl(): string | undefined }

export class Agents {
  readonly onChange = new Emitter<AgentSnapshot>(); readonly onRemoved = new Emitter<string>();
  #live = new Map<string, Live>(); #tokens = new Map<string, string>(); #d: AgentsDeps;
  constructor(d: AgentsDeps) { this.#d = d; for (const c of d.store.all<AgentConfig>('agent')) this.#live.set(c.id, { config: c, off: [] }); }

  async adapters(): Promise<AdapterInfo[]> { return Promise.all(this.#d.factories.map(async (f) => ({ kind: f.kind, preset: f.preset, label: f.label, description: f.description, defaults: f.defaults, note: f.note, ...(await f.detect()) }))); }
  list() { return [...this.#live.values()].map((l) => this.#snapshot(l)); }
  get(id: string) { const l = this.#live.get(id); if (!l) throw new TufyError('not_found', 'Agent not found'); return l; }
  snapshot(id: string) { return this.#snapshot(this.get(id)); }
  /** Maps a token from the MCP endpoint back to the agent that was given it. */
  byToken(token: string) { const id = this.#tokens.get(token); return id ? this.#live.get(id) : undefined; }

  async save(input: Omit<AgentConfig, 'id'> & { id?: string }): Promise<AgentSnapshot> {
    const cwd = path.resolve(input.cwd.replace(/^~(?=$|\/)/, homedir())); if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) throw new TufyError('bad_cwd', `Folder does not exist: ${cwd}`);
    const config: AgentConfig = { ...input, id: input.id ?? newId('agent'), cwd }; this.#factory(config); const old = this.#live.get(config.id); if (old?.task) throw new TufyError('busy', 'Stop the running task first');
    if (old) await this.disconnect(config.id); const l: Live = { config, off: [] }; this.#live.set(config.id, l); this.#d.store.put('agent', config.id, config); return this.#changed(l);
  }
  async remove(id: string) { if (this.get(id).task) throw new TufyError('busy', 'Stop the running task first'); await this.disconnect(id); this.#live.delete(id); this.#d.store.delete('agent', id); this.onRemoved.emit(id); }

  async connect(id: string): Promise<AgentSnapshot> {
    const l = this.get(id); if (this.#d.engine.stopped) throw new TufyError('stopped', 'Emergency stop is active'); const state = l.adapter?.getStatus().state; if (state === 'idle' || state === 'busy' || state === 'connecting') return this.#snapshot(l);
    if (!l.adapter) {
      l.adapter = this.#factory(l.config).create(l.config, this.#host(l)); l.off.push(l.adapter.onState.on(() => this.#changed(l)));
    }
    l.error = undefined;
    try { await l.adapter.connect(); this.#d.store.put('connected', id, true); } catch (e) { l.error = errorMessage(e); this.#d.log.warn('agent did not connect', { agent: l.config.name, error: l.error }); throw e; } finally { await this.health(id).catch(() => {}); }
    return this.#changed(l);
  }
  async disconnect(id: string, remember = true): Promise<AgentSnapshot> {
    const l = this.get(id); const a = l.adapter; if (remember) this.#d.store.delete('connected', id); if (l.mcpToken) this.#tokens.delete(l.mcpToken);
    if (a) { await a.disconnect(); l.off.forEach((f) => f()); l.off = []; l.adapter = undefined; } l.health = undefined; l.mcpToken = undefined; return this.#changed(l);
  }
  async disconnectAll(remember = false) { await Promise.all([...this.#live.keys()].map((id) => this.disconnect(id, remember).catch((e) => this.#d.log.warn('disconnect failed', { error: errorMessage(e) })))); }
  /** Reconnects what was connected when the app last closed. One failure never blocks the others. */
  async restore() { await Promise.all([...this.#live.keys()].filter((id) => this.#d.store.get('connected', id)).map((id) => this.connect(id).catch(() => {}))); }
  async health(id: string): Promise<AgentHealth> {
    const l = this.get(id); const h = l.adapter ? await l.adapter.getHealth() : { ok: false, checkedAt: Date.now(), detail: 'Not connected' }; const changed = h.ok !== l.health?.ok || h.detail !== l.health?.detail; l.health = h; if (changed) this.#changed(l); return h;
  }
  async checkAll() { await Promise.all([...this.#live].filter(([, l]) => l.adapter && !l.task).map(([id]) => this.health(id).catch(() => {}))); }

  async prepare(id: string) { await this.get(id).adapter?.prepare(); }
  async run(task: Task, input: AgentTask, onEvent: (e: AgentEvent) => void) {
    const l = this.get(task.agentId); if (!l.adapter || l.adapter.getStatus().state === 'error') await this.connect(task.agentId); const a = l.adapter!; l.task = task; const off = a.onEvent.on(onEvent); this.#changed(l);
    try { return await a.sendTask(input); } finally { off(); l.task = undefined; this.#changed(l); }
  }

  #host(l: Live): AgentHost {
    const url = l.config.exposeTools ? this.#d.mcpUrl() : undefined; let mcp: AgentHost['mcp'];
    if (url) { const token = randomBytes(32).toString('base64url'); l.mcpToken = token; this.#tokens.set(token, l.config.id); mcp = { name: `tufy_${randomBytes(4).toString('hex')}`, url, headers: { Authorization: `Bearer ${token}` } }; }
    return {
      log: this.#d.log.child(`agent:${l.config.name}`), mcp, resolveEnv: async (v) => this.#d.resolveEnv(v),
      authorize: async (req, signal) => {
        const task = l.task; if (!task) return false;
        try {
          if (task.access === 'read' && req.capability === 'agent.write') throw new PermissionDeniedError('Denied: this is a read-only task');
          await this.#d.engine.require({ ...req, actor: { type: 'agent', id: l.config.id, name: l.config.name }, taskId: task.id }, { workspace: task.cwd }, signal); return true;
        } catch (e) { if (e instanceof PermissionDeniedError) return false; throw e; }
      },
    };
  }
  #factory(c: AgentConfig) { const f = this.#d.factories.find((x) => x.preset === (c.options?.preset ?? c.kind)) ?? this.#d.factories.find((x) => x.kind === c.kind); if (!f) throw new TufyError('bad_agent', `Unknown agent type: ${c.kind}`); return f; }
  #snapshot(l: Live): AgentSnapshot {
    const s = l.adapter?.getStatus(); const m = l.adapter?.getModels();
    return { config: l.config, state: s?.state ?? 'disconnected', error: s?.error ?? l.error, health: l.health, currentTaskId: l.task?.id, models: m?.models, currentModel: m?.current ?? l.config.model, capabilities: l.adapter?.getCapabilities() ?? capabilities({}, Object.fromEntries(['streaming', 'interrupt', 'permissionPrompts', 'sessionContinuity', 'modelSelection', 'hostTools', 'usageReporting', 'codeExecution'].map((k) => [k, 'Known after connecting']))) };
  }
  #changed(l: Live) { const s = this.#snapshot(l); if (this.#live.get(l.config.id) === l) this.onChange.emit(s); return s; }
}
