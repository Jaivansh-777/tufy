import { homedir } from 'node:os';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { acpFactories, claudeCodeFactory, codexFactory, genericCliFactory, modelAgentFactory } from '@tufy/agent-adapters';
import type { AdapterFactory } from '@tufy/agent-runtime';
import { BrowserManager, browserTools } from '@tufy/browser-control';
import { ChromeBridge, type BridgeConfig, chromeTools, newBridgeConfig } from '@tufy/chrome-bridge';
import { type ComputerBackend, ComputerControl, computerTools } from '@tufy/computer-control';
import { PROVIDER_DEFAULTS, createProvider } from '@tufy/model-providers';
import { Orchestrator } from '@tufy/orchestration';
import { PermissionEngine } from '@tufy/permissions';
import { type CoreEvent, type HandoffPackage, type PermissionRule, type ProviderConfig, type ProviderStatus, type Settings, type SystemHealth, type Task, type TerminalInfo, type ToolSourceConfig, DEFAULT_SETTINGS, Emitter, Logger, TufyError, Redactor, childEnv, errorMessage } from '@tufy/shared';
import { shellFor } from '@tufy/shared/process';
import { Setup } from './setup.ts';
import { TerminalManager, execCommand } from '@tufy/terminal-runtime';
import { ToolRegistry, ToolSources, builtinTools, discoverPlugins } from '@tufy/tool-registry';
import { Voice } from '@tufy/voice';
import { Agents } from './agents.ts';
import { Secrets } from './secrets.ts';
import { Store } from './store.ts';

export const VERSION = '0.1.0';
export interface CoreOptions {
  dataDir: string; masterKey?: Buffer; keySource?: 'keyring' | 'env-key'; pluginDirs?: string[];
  /** Run agent browsers without a window. */ headless?: boolean;
  /** Processes whose windows belong to Tufy. */ selfPids?: number[];
  /** Test seams. */ factories?: AdapterFactory[]; computer?: ComputerBackend; retryDelayMs?: (a: number) => number;
}

/** Wires every subsystem together. It has no network surface of its own; see server.ts. */
/** Free OpenCode models whose providers, by OpenCode's documentation, keep no data and do not train on it. */
const FREE = ['opencode/deepseek-v4.1-flash-free', 'opencode/hy4-flash-free'];

export class Core {
  readonly events = new Emitter<CoreEvent>(); readonly redactor = new Redactor();
  readonly log: Logger; readonly store: Store; readonly secrets: Secrets; readonly engine: PermissionEngine; readonly agents: Agents; readonly orchestrator: Orchestrator;
  readonly terminals = new TerminalManager(); readonly registry: ToolRegistry; readonly sources: ToolSources; readonly browser: BrowserManager; readonly computer: ComputerControl; readonly chrome: ChromeBridge; readonly voice: Voice; readonly setup: Setup;
  mcpUrl?: string; settings: Settings; #o: CoreOptions; #started = Date.now(); #timers: NodeJS.Timeout[] = []; #dirtyTerminals = new Set<string>(); #approved = new Set<string>(); #closing?: Promise<void>;

  constructor(o: CoreOptions) {
    this.#o = o; const dir = (n: string) => { const p = path.join(o.dataDir, n); mkdirSync(p, { recursive: true, mode: 0o700 }); return p; };
    dir('.'); const logFile = path.join(dir('logs'), 'core.log'); if ((statSync(logFile, { throwIfNoEntry: false })?.size ?? 0) > 5_000_000) renameSync(logFile, logFile + '.1');
    this.log = new Logger(this.redactor, (l) => { try { appendFileSync(logFile, l + '\n', { mode: 0o600 }); } catch { /* disk full must not stop work */ } });
    this.store = new Store(path.join(o.dataDir, 'tufy.db')); this.secrets = new Secrets(this.store, this.redactor, o.masterKey, o.keySource);
    for (const [k, v] of Object.entries(process.env)) if (/(API_?KEY|TOKEN|SECRET|PASSWORD)$/i.test(k)) this.redactor.add(v);
    this.settings = { ...DEFAULT_SETTINGS, ...this.store.get<Partial<Settings>>('settings', 'main') }; const emit = (e: CoreEvent) => this.events.emit(e);

    this.engine = new PermissionEngine({ audit: (e) => { if (e.taskId && e.decision === 'allowed' && /\.(write|exec|execute|tool|call)$/.test(e.capability)) this.#approved.add(e.taskId); emit({ type: 'audit', entry: this.store.appendAudit(this.redactor.deep(e)) }); }, persistRules: (r) => this.store.put('settings', 'rules', r) }, this.store.get<PermissionRule[]>('settings', 'rules') ?? [], this.settings);
    this.engine.onApproval.on((approval) => emit({ type: 'approval', approval })); this.engine.onResolved.on((id) => emit({ type: 'approval.resolved', id }));

    this.registry = new ToolRegistry((r, c, s) => this.engine.require(r, c, s), this.store.get<string[]>('settings', 'disabledTools') ?? []);
    this.registry.onChange.on(() => emit({ type: 'tools.changed' })); this.registry.onExecution.on((execution) => emit({ type: 'tool.execution', execution: this.redactor.deep(execution) }));
    this.browser = new BrowserManager({ downloadsDir: dir('downloads'), profilesDir: dir('browser-profiles'), agentsHeadless: o.headless ?? (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY), network: (u) => this.engine.networkDecision(u), raise: (d) => this.computer.raise((c) => /chrom|msedge/i.test(c) && !/--type=/.test(c) && c.split(/[\0 ]/).includes(`--user-data-dir=${d}`)) }); this.browser.onChange.on(() => emit({ type: 'browser.changed' }));
    this.computer = new ComputerControl({ recordingsDir: dir('recordings'), selfPids: () => [process.pid, process.ppid, ...(o.selfPids ?? [])] }, o.computer); this.computer.onStatus.on((status) => emit({ type: 'computer', status }));
    let bridge = this.store.get<BridgeConfig>('settings', 'chrome'); if (!bridge) this.store.put('settings', 'chrome', (bridge = newBridgeConfig())); this.redactor.add(bridge.token); this.redactor.add(bridge.proof);
    this.chrome = new ChromeBridge(dir('chrome-extension'), bridge, this.log.child('chrome')); this.chrome.onChange.on(() => emit({ type: 'chrome', status: this.chrome.status() })); this.voice = new Voice(path.join(o.dataDir, 'voice')); this.voice.onStatus.on((status) => emit({ type: 'voice', status })); this.setup = new Setup(o.dataDir, this.voice); this.setup.onStatus.on((status) => emit({ type: 'setup', status }));
    this.registry.register([...builtinTools((c, x) => execCommand(...shellFor(c), { ...x, env: childEnv() })), ...browserTools(this.browser), ...computerTools(this.computer), ...chromeTools(this.chrome, (u) => this.engine.networkDecision(u))]);
    this.sources = new ToolSources({ registry: this.registry, log: this.log.child('tools'), resolveSecrets: async (v) => this.secrets.resolve(v), exec: (c, a, x) => execCommand(c, a, { ...x, env: childEnv() }) }); this.sources.onChange.on(() => emit({ type: 'tools.changed' }));

    this.terminals.onData.on((d) => { this.#dirtyTerminals.add(d.id); emit({ type: 'terminal.data', ...d }); });
    this.terminals.onChange.on((terminal) => { this.#dirtyTerminals.add(terminal.id); emit({ type: 'terminal', terminal }); });
    this.terminals.onRemoved.on((id) => { this.#dirtyTerminals.delete(id); this.store.delete('terminal', id); rmSync(this.#termFile(id), { force: true }); emit({ type: 'terminal.removed', id }); }); dir('terminals');
    for (const t of this.store.all<TerminalInfo>('terminal')) this.terminals.restore(t, existsSync(this.#termFile(t.id)) ? readFileSync(this.#termFile(t.id), 'utf8') : '');

    const factories = o.factories ?? [claudeCodeFactory, ...acpFactories, codexFactory, genericCliFactory, modelAgentFactory(async (id) => this.provider(id))];
    this.agents = new Agents({ store: this.store, engine: this.engine, log: this.log, factories, resolveEnv: (v) => this.secrets.resolve(v), mcpUrl: () => this.mcpUrl });
    this.orchestrator = new Orchestrator({
      log: this.log.child('queue'), save: (t) => this.store.put('task', t.id, t), remove: (id) => { this.store.delete('task', id); this.store.deleteEvents(id); }, saveHandoff: (h) => this.store.put('handoff', h.id, this.redactor.deep(h)), handoff: (id) => this.store.get<HandoffPackage>('handoff', id),
      appendEvent: (id, e) => this.store.appendEvent(id, this.redactor.deep(e)), redact: (s) => this.redactor.text(s), hadApproval: (id) => this.#approved.has(id), maxParallel: () => this.settings.maxParallelTasks, retryDelayMs: o.retryDelayMs, run: (_id, t, i, on) => this.agents.run(t, i, on),
      agent: (id) => { const a = this.agents.list().find((x) => x.config.id === id); return a && { name: a.config.name, cwd: a.config.cwd, available: !this.engine.stopped && (a.state === 'idle' || a.state === 'busy' || a.state === 'error'), why: this.engine.stopped ? 'Emergency stop is active' : `${a.config.name} is not connected` }; },
    }, this.store.all<Task>('task'));
    this.agents.onChange.on((agent) => { emit({ type: 'agent', agent }); this.orchestrator.kick(); }); this.agents.onRemoved.on((id) => { emit({ type: 'agent.removed', id }); this.orchestrator.kick(); });
    this.orchestrator.onTask.on((task) => { emit({ type: 'task', task }); if (task.endedAt && !this.orchestrator.list().some((t) => t.status === 'running')) { void this.browser.rest(); if (this.chrome.connected) void this.chrome.call('idle').catch(() => {}); } }); this.orchestrator.onEvent.on((e) => emit({ type: 'task.event', ...e })); this.orchestrator.onHandoff.on((handoff) => emit({ type: 'handoff', handoff })); this.orchestrator.onRemoved.on((id) => emit({ type: 'task.removed', id }));
  }

  /** Starts connections. Each one may fail without affecting the rest. */
  async start() {
    this.log.info('core started', { version: VERSION, pid: process.pid, secrets: this.secrets.mode });
    this.#timers.push(setInterval(() => this.#saveTerminals(), 5000), setInterval(() => void this.agents.checkAll(), 30_000), setInterval(() => this.events.emit({ type: 'system', health: this.health() }), 5000));
    void this.#resetControl(); this.chrome.start();
    const enabled = new Set(this.store.get<string[]>('settings', 'enabledPlugins') ?? []);
    const plugins = discoverPlugins(this.#o.pluginDirs ?? [path.join(this.#o.dataDir, 'plugins')], this.log).map((p) => ({ ...p, enabled: enabled.has(p.id) }));
    const set = (c: ToolSourceConfig, origin: 'user' | 'plugin') => this.sources.set(c, origin).catch((e) => this.log.warn('tool source skipped', { id: c.id, error: errorMessage(e) }));
    for (const p of plugins) void set(p, 'plugin'); for (const c of this.store.all<ToolSourceConfig>('source')) void set(c, 'user');
    void this.agents.restore();
  }

  #partner(agentId?: string) { const all = this.agents.list(); const up = all.filter((a) => a.state !== 'disconnected'); return agentId ? all.find((a) => a.config.id === agentId) : up.find((a) => a.config.id === this.settings.chatAgent) ?? up[0]; }
  /** Adds the first agent for someone who has just installed Tufy. */
  async connectFirst(p: { preset: string; provider?: 'anthropic' | 'openai' | 'google' | 'openrouter'; key?: string }) {
    const info = (await this.agents.adapters()).find((a) => a.preset === p.preset); if (!info) throw new TufyError('bad_agent', 'Unknown agent'); if (!info.installed) throw new TufyError('missing', `${info.label} is not installed`);
    const cwd = path.join(homedir(), 'Tufy'); mkdirSync(cwd, { recursive: true }); const env = { ...info.defaults.env };
    if (p.key && p.provider) { const name = `opencode.${p.provider}`; this.secrets.set(name, p.key); env[{ anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY', google: 'GEMINI_API_KEY', openrouter: 'OPENROUTER_API_KEY' }[p.provider]] = `secret:${name}`; }
    const { config } = await this.agents.save({ ...info.defaults, name: info.label, kind: info.kind, cwd, env, exposeTools: true, options: { ...info.defaults.options, preset: p.preset } } as Parameters<Agents['save']>[0]);
    try {
      let snap = await this.agents.connect(config.id);
      if (p.preset === 'opencode' && !p.key) { const model = FREE.find((m) => snap.models?.some((x) => x.id === m)); if (model && snap.currentModel !== model) { await this.agents.save({ ...config, model }); snap = await this.agents.connect(config.id); } }
      this.setSettings({ chatAgent: config.id }); return snap;
    } catch (e) { await this.agents.remove(config.id).catch(() => {}); throw e; }
  }
  /** Wakes the assistant's agent while the user is still about to say something. */
  async prepareChat() { const a = this.engine.stopped ? undefined : this.#partner(); if (a) await this.agents.prepare(a.config.id).catch((e) => this.log.warn('agent did not wake', { error: errorMessage(e) })); }
  chat(text: string, agentId?: string): Task {
    if (this.engine.stopped) throw new TufyError('stopped', 'Emergency stop is active. Release it first'); const a = this.#partner(agentId); if (!a) throw new TufyError('no_agent', 'Connect an agent first'); return this.orchestrator.chat(a.config.id, text);
  }

  async saveSource(c: ToolSourceConfig) {
    const plugin = this.sources.list().find((s) => s.config.id === c.id && s.origin === 'plugin');
    if (plugin) { const on = new Set(this.store.get<string[]>('settings', 'enabledPlugins') ?? []); if (c.enabled) on.add(c.id); else on.delete(c.id); this.store.put('settings', 'enabledPlugins', [...on]); return this.sources.set({ ...plugin.config, enabled: c.enabled }, 'plugin'); }
    const s = await this.sources.set(c); this.store.put('source', c.id, c); return s;
  }
  async removeSource(id: string) { if (this.sources.list().some((s) => s.config.id === id && s.origin === 'plugin')) throw new TufyError('plugin', 'Remove the plugin folder instead'); await this.sources.remove(id); this.store.delete('source', id); }

  /** With automatic approval agents start with control of the mouse and keyboard, otherwise the user does. */
  async #resetControl() { await this.computer.setControl(this.settings.approvals === 'auto' ? 'agents' : 'human').catch((e) => this.log.warn('computer control unavailable', { error: errorMessage(e) })); }
  setSettings(p: Partial<Settings>) { const changed = p.approvals && p.approvals !== this.settings.approvals; this.settings = { ...this.settings, ...p }; this.engine.settings = this.settings; this.store.put('settings', 'main', this.settings); this.orchestrator.kick(); if (changed && !this.engine.stopped) void this.#resetControl(); return this.settings; }

  providers(): ProviderStatus[] { return this.store.all<ProviderConfig>('provider').map((config) => { const c = this.#credential(config); return { config, hasCredential: !!c, credentialSource: c?.source }; }); }
  #credential(c: ProviderConfig): { source: 'secret' | 'env'; name: string } | undefined { if (c.secret && this.secrets.has(c.secret)) return { source: 'secret', name: c.secret }; const env = c.envVar ?? PROVIDER_DEFAULTS[c.kind].envVar; return env && process.env[env] ? { source: 'env', name: env } : undefined; }
  provider(id: string) {
    const c = this.store.get<ProviderConfig>('provider', id); if (!c) throw new TufyError('not_found', 'Model provider not found'); const url = c.baseUrl || PROVIDER_DEFAULTS[c.kind].baseUrl;
    if (url && this.engine.networkDecision(url) === 'deny') throw new TufyError('blocked', 'Network policy blocks this provider'); const k = this.#credential(c); return createProvider(c, k && (k.source === 'secret' ? this.secrets.get(k.name) : process.env[k.name]));
  }

  health(): SystemHealth { return { uptimeMs: Date.now() - this.#started, memoryMb: Math.round(process.memoryUsage().rss / 1e6), version: VERSION, secretStorage: this.secrets.mode, stopped: this.engine.stopped, queuePaused: this.orchestrator.paused, dataDir: this.#o.dataDir }; }

  /** Stops everything agents are doing. User terminals and user browser sessions stay open. */
  async emergencyStop() {
    this.engine.emergencyStop(); this.orchestrator.setPaused(true); this.orchestrator.cancelRunning('Emergency stop'); this.events.emit({ type: 'system', health: this.health() });
    this.store.appendAudit({ at: Date.now(), actor: 'user', capability: 'system.stop', resource: '*', decision: 'info', reason: 'emergency stop' });
    await Promise.allSettled([this.computer.setControl('paused'), this.agents.disconnectAll(true), this.terminals.killOwnedByAgents(), this.browser.closeOwnedByAgents()]);
  }
  release() { this.engine.release(); void this.#resetControl(); this.store.appendAudit({ at: Date.now(), actor: 'user', capability: 'system.release', resource: '*', decision: 'info', reason: 'emergency stop released' }); this.events.emit({ type: 'system', health: this.health() }); }

  #termFile(id: string) { return path.join(this.#o.dataDir, 'terminals', `${id.replace(/\W/g, '')}.log`); }
  #saveTerminals() {
    if (!this.#dirtyTerminals.size) return; const all = new Map(this.terminals.list().map((t) => [t.id, t]));
    for (const id of this.#dirtyTerminals) { const t = all.get(id); if (t) { this.store.put('terminal', id, t); writeFileSync(this.#termFile(id), this.redactor.text(this.terminals.snapshot(id).data), { mode: 0o600 }); } } this.#dirtyTerminals.clear();
  }
  close(): Promise<void> {
    return (this.#closing ??= (async () => {
      // Saved before the processes are killed, so they come back as open sessions rather than failed ones.
      this.#timers.forEach(clearInterval); this.#saveTerminals(); await this.orchestrator.close();
      await Promise.allSettled([this.agents.disconnectAll(), this.terminals.closeAll(), this.browser.closeAll(), this.sources.closeAll(), this.computer.dispose(), this.chrome.close()]); this.voice.stop(); this.setup.close(); this.log.info('core stopped'); this.store.close();
    })());
  }
}
