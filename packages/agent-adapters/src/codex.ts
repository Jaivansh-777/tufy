import { type AdapterFactory, type AgentOutcome, type AgentTask, AgentError, BaseAdapter, JsonLineProcess, agentEnv, capabilities, cliHealth, detectCli, findExecutable } from '@tufy/agent-runtime';

type Msg = Record<string, any>;

/** Runs `codex exec --json`, one process per task, resuming the same thread. Codex enforces limits with its own OS sandbox. */
export class CodexAdapter extends BaseAdapter {
  #proc?: JsonLineProcess; #thread?: string; #threadCwd?: string; #ready = false;
  get #command() { return this.config.command ?? 'codex'; }
  getCapabilities() {
    return capabilities({ streaming: 'Per step, not per word', interrupt: 'Stops the process', sessionContinuity: true, modelSelection: true, usageReporting: true, codeExecution: 'Inside the Codex sandbox, without network access' },
      { permissionPrompts: 'codex exec cannot ask. Tufy limits it with the Codex sandbox instead', hostTools: 'Not connected in this version' });
  }
  getHealth() { return cliHealth(this.#command, this.#ready); }
  protected async doConnect() { if (!findExecutable(this.#command)) throw new AgentError(`${this.#command} was not found on PATH`); this.#ready = true; }
  protected async doDisconnect() { this.#ready = false; await this.#proc?.stop(); }
  protected async doInterrupt() { this.#proc?.signal('SIGINT'); await this.#proc?.stop(2000); }

  protected async runTask(task: AgentTask) {
    const env = await agentEnv(this.config, this.host, ['CODEX_API_KEY', 'OPENAI_API_KEY']);
    const args = ['exec', '--json', '--skip-git-repo-check', '--sandbox', task.access === 'write' ? 'workspace-write' : 'read-only'];
    if (this.config.model) args.push('--model', this.config.model);
    if (this.#thread && this.#threadCwd === task.cwd) args.push('resume', this.#thread, '-'); else { this.#thread = undefined; args.push('-'); }
    const proc = new JsonLineProcess(findExecutable(this.#command) ?? this.#command, args, { cwd: task.cwd, env });
    this.#proc = proc;
    return new Promise<AgentOutcome['status']>((resolve, reject) => {
      let done = false; let failure: string | undefined;
      proc.onMessage.on((raw) => {
        const m = raw as Msg;
        if (m.type === 'thread.started') { this.#thread = m.thread_id; this.#threadCwd = task.cwd; }
        else if (m.type === 'turn.completed') { done = true; this.emit({ type: 'usage', inputTokens: m.usage?.input_tokens, outputTokens: m.usage?.output_tokens }); }
        else if (m.type === 'turn.failed') failure = m.error?.message ?? 'Codex reported a failed turn';
        else if (m.type === 'error') this.emit({ type: 'notice', level: 'warn', text: String(m.message ?? 'Codex error') });
        else if (typeof m.type === 'string' && m.type.startsWith('item.')) this.#item(m.type, m.item ?? {});
      });
      proc.onExit.on(({ code, stderr }) => {
        if (task.signal.aborted) resolve('interrupted');
        else if (failure || !done || code !== 0) reject(new AgentError(failure ?? (stderr.slice(-400) || `Codex exited with code ${code}`), !failure && code === null));
        else resolve('completed');
      });
      proc.end(task.prompt);
    });
  }
  #item(type: string, i: Msg) {
    const status = type === 'item.completed' ? (i.status === 'failed' || i.exit_code ? 'failed' : 'done') : 'running';
    if (i.type === 'agent_message') { if (type === 'item.completed') { this.resetText(); this.emit({ type: 'text', text: String(i.text ?? '') }); } }
    else if (i.type === 'reasoning') { if (type === 'item.completed') this.emit({ type: 'thinking', text: String(i.text ?? '') }); }
    else if (i.type === 'error') this.emit({ type: 'notice', level: 'warn', text: String(i.message ?? '') });
    else if (i.type) this.emit({ type: 'tool', callId: String(i.id), kind: i.type, status, title: String(i.command ?? i.query ?? i.tool ?? (i.changes ? i.changes.map((c: Msg) => `${c.kind} ${c.path}`).join(', ') : i.type)), output: i.aggregated_output ? String(i.aggregated_output).slice(0, 8000) : undefined });
  }
}
export const codexFactory: AdapterFactory = {
  kind: 'codex', preset: 'codex', label: 'OpenAI Codex CLI', description: "OpenAI's coding agent, run inside its own sandbox.",
  defaults: { command: 'codex' }, detect: () => detectCli('codex'), create: (c, h) => new CodexAdapter(c, h),
};
