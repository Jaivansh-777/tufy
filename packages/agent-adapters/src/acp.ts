import { errorMessage, withTimeout } from '@tufy/shared';
import { type AdapterFactory, type AgentOutcome, type AgentTask, AgentError, BaseAdapter, JsonLineProcess, agentEnv, capabilities, cliHealth, detectCli, findExecutable } from '@tufy/agent-runtime';
import { type ToolIntent, toolRequests } from './classify-tool.ts';

type Msg = Record<string, any>;
const INTENT: Record<string, ToolIntent> = { read: 'read', search: 'read', edit: 'write', delete: 'write', move: 'write', execute: 'execute', fetch: 'fetch' };
const STATUS = { pending: 'pending', in_progress: 'running', completed: 'done', failed: 'failed' } as const;

/** How long an agent may sit idle before its process is stopped. Agents take 100 to 300 MB each, and they come back with the same session. */
export const REST_AFTER = { used: 10 * 60_000, unused: 90_000 };

/** Client for the Agent Client Protocol v1 (JSON-RPC over stdio): OpenCode, Gemini CLI, Antigravity and others. */
export class AcpAdapter extends BaseAdapter {
  #proc?: JsonLineProcess; #id = 0; #pending = new Map<number, { resolve(v: Msg): void; reject(e: Error): void }>();
  #sessionId?: string; #cwd = ''; #init: Msg = {}; #models: { id: string; name: string }[] = []; #currentModel?: string; #signal?: AbortSignal;
  #passEnv: string[]; #caveat: string; #used = false; #resting = false; #waking?: Promise<void>; #restTimer?: NodeJS.Timeout; #replaying = false;
  constructor(config: ConstructorParameters<typeof BaseAdapter>[0], host: ConstructorParameters<typeof BaseAdapter>[1], passEnv: string[] = [], caveat = 'The agent decides which actions need a prompt') { super(config, host); this.#passEnv = passEnv; this.#caveat = caveat; }
  get #command() { return this.config.command ?? ''; }

  getCapabilities() {
    const http = !!this.#init.agentCapabilities?.mcpCapabilities?.http; const known = !!this.#init.protocolVersion;
    return capabilities({
      streaming: true, interrupt: true, permissionPrompts: this.#caveat, sessionContinuity: true, usageReporting: 'When the agent sends it', codeExecution: true,
      ...(this.#models.length || !known ? { modelSelection: true as const } : {}), ...(http || !known ? { hostTools: true as const } : {}),
    }, { modelSelection: 'The agent did not list any models', hostTools: 'The agent does not accept HTTP MCP servers' });
  }
  async getHealth() { if (this.#resting) return { ok: true, checkedAt: Date.now(), detail: 'Resting to save memory. It starts by itself when needed' }; return cliHealth(this.#command, !!this.#proc?.alive, this.#init.agentInfo ? `Connected to ${this.#init.agentInfo.name} ${this.#init.agentInfo.version ?? ''}`.trim() : ''); }
  override getModels() { return { models: this.#models, current: this.#currentModel ?? this.config.model }; }

  protected async doConnect() { this.#used = false; await this.#start(); await this.#session(this.config.cwd); this.#restLater(); }
  async #start() {
    const bin = findExecutable(this.#command); if (!bin) throw new AgentError(`${this.#command || 'The agent command'} was not found on PATH`);
    const proc = new JsonLineProcess(bin, this.config.args ?? [], { cwd: this.config.cwd, env: await agentEnv(this.config, this.host, this.#passEnv), onNoise: (l) => this.host.log.warn('unparsed agent output', { line: l.slice(0, 200) }) });
    this.#proc = proc;
    proc.onMessage.on((m) => { if (this.#proc === proc) this.#onMessage(m as Msg); });
    proc.onExit.on(({ code, stderr }) => {
      if (this.#proc !== proc) return;
      this.#proc = undefined; const why = `The agent exited (code ${code ?? 'none'})${stderr ? `: ${stderr.slice(-400)}` : ''}`;
      this.setState('error', why); for (const p of this.#pending.values()) p.reject(new AgentError(why, true)); this.#pending.clear();
    });
    this.#init = await withTimeout(this.#call('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'tufy', version: '0.1.0' } }), 30_000, 'Agent handshake');
    if (this.#init.protocolVersion !== 1) throw new AgentError(`The agent speaks ACP version ${this.#init.protocolVersion}, Tufy supports version 1`);
  }
  #restLater() { clearTimeout(this.#restTimer); this.#restTimer = setTimeout(() => void this.#rest(), this.#used ? REST_AFTER.used : REST_AFTER.unused); this.#restTimer.unref(); }
  /** Stops the process but keeps the session id. An agent that cannot reopen a session is left running, so it never forgets a conversation. */
  async #rest() {
    const p = this.#proc; const c = this.#init.agentCapabilities ?? {}; if (!p?.alive || this.getStatus().state !== 'idle' || this.#waking) return; if (this.#used && !c.sessionCapabilities?.resume && !c.loadSession) return;
    this.#proc = undefined; this.#resting = true; await p.stop();
  }
  /** Starts a resting agent again. Safe to call at any time, for example when the user is about to speak. */
  override prepare(): Promise<void> {
    if (!this.#resting) { if (this.getStatus().state === 'idle') this.#restLater(); return Promise.resolve(); }
    return (this.#waking ??= (async () => {
      try { await this.#start(); if (this.#used) await this.#reopen(); else await this.#session(this.config.cwd); this.#resting = false; this.#restLater(); }
      catch (e) { const p = this.#proc; this.#proc = undefined; await p?.stop(); this.#resting = false; this.setState('error', errorMessage(e)); throw e; }
    })().finally(() => { this.#waking = undefined; }));
  }
  async #reopen() {
    const c = this.#init.agentCapabilities ?? {}; const params = { sessionId: this.#sessionId, cwd: this.#cwd, mcpServers: this.#mcp() };
    // Loading sends the whole conversation again, which must not appear as new output.
    try { this.#replaying = true; const s = await withTimeout(this.#call(c.sessionCapabilities?.resume ? 'session/resume' : 'session/load', params), 45_000, 'Reopening the session'); this.#readModels(s); await this.#selectModel(); }
    catch (e) { this.host.log.warn('session not reopened', { error: errorMessage(e) }); this.#replaying = false; await this.#session(this.#cwd); this.emit({ type: 'notice', level: 'warn', text: 'The agent could not reopen the earlier conversation and started a new one' }); } finally { this.#replaying = false; }
  }
  protected async doDisconnect() { clearTimeout(this.#restTimer); this.#resting = false; const p = this.#proc; this.#proc = undefined; this.#sessionId = undefined; for (const x of this.#pending.values()) x.reject(new AgentError('Disconnected')); this.#pending.clear(); await p?.stop(); }

  #mcp() {
    return this.host.mcp && this.#init.agentCapabilities?.mcpCapabilities?.http
      ? [{ type: 'http', name: this.host.mcp.name, url: this.host.mcp.url, headers: Object.entries(this.host.mcp.headers).map(([name, value]) => ({ name, value })) }] : [];
  }
  async #session(cwd: string) {
    const s = await withTimeout(this.#call('session/new', { cwd, mcpServers: this.#mcp() }), 45_000, 'Opening a session');
    this.#sessionId = String(s.sessionId); this.#cwd = cwd; this.#readModels(s); await this.#selectModel();
  }
  async #selectModel() {
    if (this.config.model) {
      if (this.#modelOption) this.#readModels(await this.#call('session/set_config_option', { sessionId: this.#sessionId, configId: this.#modelOption, value: this.config.model }));
      else if (this.#models.length) { await this.#call('session/set_model', { sessionId: this.#sessionId, modelId: this.config.model }); this.#currentModel = this.config.model; }
    }
  }
  #modelOption?: string;
  #readModels(s: Msg) {
    const opt = (s.configOptions ?? []).find((o: Msg) => o.category === 'model' || o.id === 'model'); const choices: Msg[] = (opt?.options ?? []).flatMap((o: Msg) => o.options ?? [o]); const listed: Msg[] = s.models?.availableModels ?? [];
    // Antigravity sends both. Its longer list also has the thinking level, which decides how fast it answers.
    if (opt && choices.length >= listed.length) { this.#modelOption = String(opt.id); this.#models = choices.map((o) => ({ id: String(o.value), name: String(o.name ?? o.value) })); this.#currentModel = opt.currentValue; }
    else if (listed.length) { this.#modelOption = undefined; this.#models = listed.map((m) => ({ id: String(m.modelId), name: String(m.name ?? m.modelId) })); this.#currentModel = s.models.currentModelId; }
  }

  protected async runTask(task: AgentTask): Promise<AgentOutcome['status']> {
    clearTimeout(this.#restTimer); await this.prepare(); clearTimeout(this.#restTimer); if (task.signal.aborted) { this.#restLater(); return 'interrupted'; }
    if (!this.#proc?.alive) throw new AgentError('The agent is not running', true);
    this.#used = true; if (this.#cwd !== task.cwd) await this.#session(task.cwd);
    this.#signal = task.signal;
    try {
      const r = await this.#call('session/prompt', { sessionId: this.#sessionId, prompt: [{ type: 'text', text: task.prompt }] });
      if (r.usage) this.emit({ type: 'usage', inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens });
      if (r.stopReason === 'refusal') throw new AgentError('The agent refused this task');
      if (r.stopReason === 'max_tokens' || r.stopReason === 'max_turn_requests') this.emit({ type: 'notice', level: 'warn', text: `The agent stopped early: ${r.stopReason}` });
      return r.stopReason === 'cancelled' ? 'interrupted' : 'completed';
    } finally { this.#signal = undefined; this.#restLater(); }
  }
  protected async doInterrupt() {
    const proc = this.#proc; proc?.send({ jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: this.#sessionId } });
    // An agent that ignores cancel is killed so the stop button always works.
    setTimeout(() => { if (this.getStatus().state === 'busy' && this.#signal?.aborted && this.#proc === proc) void proc?.stop(500); }, 5000).unref();
  }

  #call(method: string, params: Msg): Promise<Msg> {
    const id = ++this.#id;
    return new Promise((resolve, reject) => { if (!this.#proc?.alive) return reject(new AgentError('The agent is not running', true)); this.#pending.set(id, { resolve, reject }); this.#proc.send({ jsonrpc: '2.0', id, method, params }); });
  }
  #onMessage(m: Msg) {
    if (m.method) {
      if (m.method === 'session/update') return this.#onUpdate(m.params?.update ?? {});
      if (m.id === undefined) return;
      if (m.method === 'session/request_permission') return void this.#onPermission(m);
      return this.#proc?.send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `Tufy does not offer ${m.method}` } });
    }
    const p = this.#pending.get(m.id); if (!p) return; this.#pending.delete(m.id);
    if (m.error) p.reject(new AgentError([m.error.message, typeof m.error.data === 'string' ? m.error.data : m.error.data?.message ?? m.error.data?.details].filter(Boolean).join(': ') || 'Agent error')); else p.resolve(m.result ?? {});
  }
  #onUpdate(u: Msg) {
    if (this.#replaying) return;
    if (u.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text') this.emit({ type: 'text', text: String(u.content.text) });
    else if (u.sessionUpdate === 'agent_thought_chunk' && u.content?.type === 'text') this.emit({ type: 'thinking', text: String(u.content.text) });
    else if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') {
      if (u.sessionUpdate === 'tool_call') this.resetText();
      const out = (u.content ?? []).map((c: Msg) => c.content?.text ?? (c.type === 'diff' ? `Changed ${c.path}` : '')).filter(Boolean).join('\n');
      this.emit({ type: 'tool', callId: String(u.toolCallId), title: readable(String(u.title ?? ''), u.rawInput?.code), kind: u.kind, status: STATUS[u.status as keyof typeof STATUS] ?? 'running', input: u.rawInput ? JSON.stringify(u.rawInput).slice(0, 4000) : undefined, output: out ? out.slice(0, 8000) : undefined });
    }
  }
  async #onPermission(m: Msg) {
    const proc = this.#proc; const t = m.params?.toolCall ?? {}; const options: Msg[] = m.params?.options ?? []; let ok = false;
    try {
      const name = String(t.name ?? t.title ?? 'a tool'); const signal = this.#signal;
      if (signal) {
        // Tufy checks calls to its own tools at the MCP endpoint. The whole name must match, because some agents put the raw command here.
        if (this.host.mcp && new RegExp(`^(mcp_{1,2})?${this.host.mcp.name}[_./:-]+[A-Za-z0-9_-]+$`).test(name)) ok = true;
        else {
          ok = true;
          const reqs = toolRequests(this.config.name, this.#cwd, { name, title: t.title, intent: INTENT[t.kind] ?? 'other', input: t.rawInput ?? {}, paths: (t.locations ?? []).map((l: Msg) => l.path).filter((p: unknown) => typeof p === 'string') });
          for (const q of reqs) if (!(await this.host.authorize(q, signal))) { ok = false; break; }
        }
      }
    } catch (e) { ok = false; this.host.log.error('authorization failed', { error: errorMessage(e) }); }
    // Only one-time answers go back. Standing permission lives in Tufy, not in the agent.
    const pick = options.find((o) => o.kind === (ok ? 'allow_once' : 'reject_once'));
    proc?.send({ jsonrpc: '2.0', id: m.id, result: { outcome: pick ? { outcome: 'selected', optionId: pick.optionId } : { outcome: 'cancelled' } } });
  }
}

/** OpenCode wraps tool calls in a small program titled "execute". The tools it calls say more. */
const readable = (title: string, code: unknown) => (title === 'execute' && typeof code === 'string' && [...new Set([...code.matchAll(/\btools\.\w+\.(\w+)\(/g)].map((m) => m[1]))].join(', ')) || title;

const preset = (preset: string, label: string, description: string, command: string, args: string[], passEnv: string[], extra: Partial<AdapterFactory> = {}, env?: Record<string, string>, caveat?: string): AdapterFactory => ({
  kind: 'acp', preset, label, description, defaults: { command, args, exposeTools: true, ...(env ? { env } : {}) }, detect: () => detectCli(command), create: (c, h) => new AcpAdapter(c, h, passEnv, caveat), ...extra,
});
export const acpFactories: AdapterFactory[] = [
  preset('opencode', 'OpenCode', 'Open source coding agent with many model providers.', 'opencode', ['acp'], ['OPENCODE_API_KEY', 'OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY'], {},
    // OpenCode allows everything by default. This makes it ask Tufy instead.
    { OPENCODE_CONFIG_CONTENT: '{"permission":{"*":"ask","read":"allow","glob":"allow","grep":"allow","list":"allow","todowrite":"allow"}}' }),
  preset('gemini', 'Gemini CLI', "Google's terminal agent, over its ACP mode.", 'gemini', ['--acp'], ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_GENAI_USE_VERTEXAI']),
  preset('antigravity', 'Antigravity CLI', "Google's agy agent, over its ACP mode.", 'agy', ['acp'], ['GEMINI_API_KEY'], { note: 'Edits workspace files without asking.' }, undefined,
    'Partial. It edits files in its workspace without asking, and obeys the allow list saved in its own settings'),
  preset('acp', 'Custom ACP agent', 'Any agent that speaks the Agent Client Protocol over stdio.', '', [], [], { detect: async () => ({ installed: true }) }),
];
