import { randomUUID } from 'node:crypto';
import { type AgentConfig, type AgentHealth, errorMessage, newId, withTimeout } from '@tufy/shared';
import { type AdapterFactory, type AgentOutcome, type AgentTask, AgentError, BaseAdapter, JsonLineProcess, agentEnv, capabilities, cliHealth, detectCli, findExecutable } from '@tufy/agent-runtime';
import { type ToolIntent, toolRequests } from './classify-tool.ts';

const INTENT: Record<string, ToolIntent> = { Bash: 'execute', Read: 'read', Glob: 'read', Grep: 'read', LS: 'read', Edit: 'write', MultiEdit: 'write', Write: 'write', NotebookEdit: 'write', WebFetch: 'fetch' };
type Msg = Record<string, any>;

/**
 * Drives `claude -p` over its streaming JSON protocol. Every permission prompt Claude Code raises is answered by Tufy.
 * The user's own Claude settings are not loaded, so allow-lists stored there cannot bypass the control plane.
 */
export class ClaudeCodeAdapter extends BaseAdapter {
  #proc?: JsonLineProcess; #cwd = ''; #sessionId?: string; #models: { id: string; name: string }[] = []; #activeModel?: string;
  #turn?: { resolve(s: AgentOutcome['status']): void; reject(e: Error): void; signal: AbortSignal; streamed: boolean };
  #control = new Map<string, (r: Msg) => void>();
  get #command() { return this.config.command ?? 'claude'; }

  getCapabilities() {
    return capabilities({
      streaming: true, interrupt: true, permissionPrompts: 'Claude Code may run commands it rates read-only without asking', sessionContinuity: true,
      modelSelection: true, hostTools: true, usageReporting: true, codeExecution: true,
    });
  }
  getHealth(): Promise<AgentHealth> { return cliHealth(this.#command, !!this.#proc?.alive); }
  override getModels() { return { models: this.#models, current: this.#activeModel ?? this.config.model }; }

  protected async doConnect() { await this.#start(this.config.cwd); }
  protected async doDisconnect() { const p = this.#proc; this.#proc = undefined; await p?.stop(); }

  async #start(cwd: string) {
    const bin = findExecutable(this.#command); if (!bin) throw new AgentError(`${this.#command} was not found on PATH`);
    await this.doDisconnect();
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--permission-mode', 'manual', '--permission-prompt-tool', 'stdio', '--setting-sources', '', '--strict-mcp-config', '--disallowedTools', 'AskUserQuestion'];
    if (this.config.model) args.push('--model', this.config.model);
    if (this.#sessionId && this.#cwd === cwd) args.push('--resume', this.#sessionId); else this.#sessionId = undefined;
    const env = await agentEnv(this.config, this.host, ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN']);
    const mcp = this.host.mcp;
    if (mcp) {
      // The token stays in the environment, never on the command line where other users could see it.
      env.TUFY_MCP_AUTH = mcp.headers.Authorization ?? '';
      args.push('--mcp-config', JSON.stringify({ mcpServers: { [mcp.name]: { type: 'http', url: mcp.url, headers: { Authorization: '${TUFY_MCP_AUTH}' } } } }));
    }
    const proc = new JsonLineProcess(bin, args, { cwd, env, onNoise: (l) => this.host.log.warn('unparsed claude output', { line: l.slice(0, 200) }) });
    this.#proc = proc; this.#cwd = cwd;
    proc.onMessage.on((m) => { if (this.#proc === proc) this.#onMessage(m as Msg); });
    proc.onExit.on(({ code, stderr }) => {
      if (this.#proc !== proc) return;
      this.#proc = undefined; const why = `Claude Code exited (code ${code ?? 'none'})${stderr ? `: ${stderr.slice(-400)}` : ''}`;
      for (const r of this.#control.values()) r({ subtype: 'error', error: why }); this.#control.clear();
      this.setState('error', why); this.#turn?.reject(new AgentError(why, true)); this.#turn = undefined;
    });
    const init = await withTimeout(this.#request({ subtype: 'initialize' }), 30_000, 'Claude Code handshake');
    this.#models = (Array.isArray(init.models) ? init.models : []).flatMap((m: Msg) => (typeof m?.value === 'string' ? [{ id: m.value, name: String(m.displayName ?? m.value) }] : []));
  }

  #request(request: Msg): Promise<Msg> {
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      this.#control.set(id, (r) => (r.subtype === 'success' ? resolve(r.response ?? {}) : reject(new AgentError(String(r.error ?? 'Claude Code refused a control request')))));
      this.#proc?.send({ type: 'control_request', request_id: id, request });
    });
  }

  protected async runTask(task: AgentTask) {
    if (!this.#proc?.alive || this.#cwd !== task.cwd) await this.#start(task.cwd);
    return new Promise<AgentOutcome['status']>((resolve, reject) => {
      this.#turn = { resolve, reject, signal: task.signal, streamed: false };
      this.#proc!.send({ type: 'user', message: { role: 'user', content: task.prompt } });
    }).finally(() => { this.#turn = undefined; });
  }
  protected async doInterrupt() {
    try { await withTimeout(this.#request({ subtype: 'interrupt' }), 5000, 'Interrupt'); } catch { await this.#proc?.stop(500); }
  }

  #onMessage(m: Msg) {
    switch (m.type) {
      case 'control_response': { const r = m.response ?? {}; const f = this.#control.get(r.request_id); this.#control.delete(r.request_id); f?.(r); break; }
      case 'control_request': void this.#onControl(m); break;
      case 'system': if (m.subtype === 'init') { this.#sessionId = m.session_id; this.#activeModel = m.model; } break;
      case 'stream_event': {
        if (m.parent_tool_use_id) break;
        const d = m.event?.delta;
        if (m.event?.type === 'content_block_delta' && d?.type === 'text_delta') { if (this.#turn) this.#turn.streamed = true; this.emit({ type: 'text', text: String(d.text) }); }
        if (m.event?.type === 'content_block_delta' && d?.type === 'thinking_delta' && d.thinking) this.emit({ type: 'thinking', text: String(d.thinking) });
        if (m.event?.type === 'content_block_stop') this.resetText();
        break;
      }
      case 'assistant': for (const c of m.message?.content ?? []) if (c.type === 'tool_use') {
        this.emit({ type: 'tool', callId: String(c.id), title: describe(c.name, c.input), kind: String(c.name), status: 'running', input: JSON.stringify(c.input).slice(0, 4000) });
      } break;
      case 'user': if (Array.isArray(m.message?.content)) for (const c of m.message.content) if (c.type === 'tool_result') {
        const out = typeof c.content === 'string' ? c.content : (c.content ?? []).map((x: Msg) => x.text ?? `[${x.type}]`).join('\n');
        this.emit({ type: 'tool', callId: String(c.tool_use_id), title: '', status: c.is_error ? 'failed' : 'done', output: String(out).slice(0, 8000) });
      } break;
      case 'result': {
        this.emit({ type: 'usage', inputTokens: (m.usage?.input_tokens ?? 0) + (m.usage?.cache_read_input_tokens ?? 0) + (m.usage?.cache_creation_input_tokens ?? 0), outputTokens: m.usage?.output_tokens, costUsd: m.total_cost_usd });
        const t = this.#turn; if (!t) break;
        if (m.is_error && !t.signal.aborted) t.reject(new AgentError(String(m.result ?? m.errors?.join('; ') ?? m.subtype), m.api_error_status === 429 || m.api_error_status >= 500));
        else { if (!t.streamed && typeof m.result === 'string' && m.result) this.emit({ type: 'text', text: m.result }); t.resolve(t.signal.aborted ? 'interrupted' : 'completed'); }
        break;
      }
    }
  }

  async #onControl(m: Msg) {
    const r = m.request ?? {}; const proc = this.#proc;
    const reply = (response: Msg) => proc?.send({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
    if (r.subtype !== 'can_use_tool') return proc?.send({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'Unsupported control request' } });
    let ok = false;
    try { ok = await this.#authorize(String(r.tool_name), r.input ?? {}, r.blocked_path); } catch (e) { this.host.log.error('authorization failed', { error: errorMessage(e) }); }
    reply(ok ? { behavior: 'allow', updatedInput: r.input ?? {} } : { behavior: 'deny', message: 'The Tufy user or policy denied this action. Do not try to work around it.' });
  }
  async #authorize(tool: string, input: Msg, blocked?: unknown) {
    const signal = this.#turn?.signal; if (!signal) return false;
    // Tufy checks calls to its own tools at the MCP endpoint.
    if (this.host.mcp && tool.startsWith(`mcp__${this.host.mcp.name}__`)) return true;
    const reqs = toolRequests(this.config.name, this.#cwd, { name: tool, intent: INTENT[tool] ?? 'other', input, paths: typeof blocked === 'string' && INTENT[tool] !== 'execute' ? [blocked] : [] });
    for (const q of reqs) if (!(await this.host.authorize(q, signal))) return false;
    return true;
  }
}
function describe(name: string, input: Msg = {}) { const v = input.command ?? input.file_path ?? input.pattern ?? input.url ?? input.description ?? ''; return v ? `${name}: ${String(v).slice(0, 160)}` : name; }

export const claudeCodeFactory: AdapterFactory = {
  kind: 'claude-code', preset: 'claude-code', label: 'Claude Code', description: "Anthropic's coding agent, using your existing sign-in or an API key.",
  defaults: { command: 'claude', exposeTools: true }, detect: () => detectCli('claude'), create: (c: AgentConfig, h) => new ClaudeCodeAdapter({ ...c, id: c.id || newId('agent') }, h),
};
