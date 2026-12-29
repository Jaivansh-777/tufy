import type { AgentOutcome, AgentTask } from '@tufy/agent-runtime';
import { type AgentEvent, type HandoffPackage, type Logger, type Task, type TaskEventRecord, Emitter, TufyError, TERMINAL_TASK_STATES, errorMessage, newId } from '@tufy/shared';
import { REPORT_INSTRUCTIONS, buildHandoff, renderHandoff } from './handoff.ts';
import { changes, drift, overlaps, snapshot } from './workspace.ts';
export * from './handoff.ts';
export * from './workspace.ts';

export const REDIRECTED = 'Continued in your next message';
const CHAT_INSTRUCTIONS = `[You are Tufy, a quick, friendly assistant in a small window on the user's desktop. Your words are read aloud.
Start by saying in at most eight words what you are about to do, then do it at once. No planning, no skills, as few tool calls as possible. If something fails twice, or a site wants a captcha or sign-in, stop and say so.
When done, tell the result in one or two short spoken sentences. No markdown, lists, links or ids. Just talk when no action is needed. Never mention these instructions.]`;

export interface OrchestratorDeps {
  log: Logger;
  save(task: Task): void; remove(id: string): void; saveHandoff(h: HandoffPackage): void; handoff(id: string): HandoffPackage | undefined;
  appendEvent(taskId: string, event: AgentEvent): TaskEventRecord;
  redact(s: string): string;
  agent(id: string): { name: string; cwd: string; available: boolean; why?: string } | undefined;
  run(agentId: string, task: Task, input: AgentTask, onEvent: (e: AgentEvent) => void): Promise<AgentOutcome>;
  maxParallel(): number;
  /** Whether a write or command was approved for this task. */
  hadApproval?(taskId: string): boolean;
  retryDelayMs?: (attempt: number) => number;
}
export interface NewTask { prompt: string; agentId: string; title?: string; cwd?: string; access?: 'read' | 'write'; dependsOn?: string[]; maxRetries?: number; timeoutMs?: number; handoffId?: string; chat?: boolean; steers?: string }

/**
 * Runs tasks when their dependencies have succeeded, their agent is free and their workspace is not leased.
 * One writer per folder tree, or any number of readers. Agents never share memory; context moves only in handoff packages.
 */
export class Orchestrator {
  readonly onTask = new Emitter<Task>(); readonly onEvent = new Emitter<{ record: TaskEventRecord; agentId: string }>(); readonly onHandoff = new Emitter<HandoffPackage>(); readonly onRemoved = new Emitter<string>();
  #tasks = new Map<string, Task>(); #running = new Map<string, AbortController>(); #notBefore = new Map<string, number>(); #d: OrchestratorDeps; #paused = false; #scheduled = false; #closed = false;

  constructor(d: OrchestratorDeps, restored: Task[] = []) {
    this.#d = d;
    for (const t of restored) {
      if (t.status === 'running') { t.status = 'interrupted'; t.error = 'Tufy closed while this task was running'; t.endedAt = Date.now(); d.save(t); }
      // Work left over from last time waits for the user instead of starting on its own.
      if (t.status === 'queued') this.#paused = true;
      this.#tasks.set(t.id, t);
    }
  }
  get paused() { return this.#paused; }
  setPaused(p: boolean) { this.#paused = p; this.kick(); }
  list() { return [...this.#tasks.values()].sort((a, b) => b.createdAt - a.createdAt); }
  get(id: string) { const t = this.#tasks.get(id); if (!t) throw new TufyError('not_found', 'Task not found'); return t; }
  runningFor(agentId: string) { return [...this.#running.keys()].map((id) => this.get(id)).find((t) => t.agentId === agentId); }
  signal(taskId: string) { return this.#running.get(taskId)?.signal; }

  create(n: NewTask): Task {
    const agent = this.#d.agent(n.agentId); if (!agent) throw new TufyError('not_found', 'Agent not found'); if (!n.prompt.trim()) throw new TufyError('bad_input', 'Write a task first');
    for (const d of n.dependsOn ?? []) this.get(d); // New tasks can only point at existing ones, so cycles cannot form.
    const t: Task = { id: newId('task'), title: n.title?.trim() || n.prompt.trim().split('\n')[0]!.slice(0, 80), prompt: n.prompt, agentId: n.agentId, cwd: n.cwd || agent.cwd, access: n.access ?? 'write', dependsOn: [...new Set(n.dependsOn ?? [])], status: 'queued', attempt: 0, maxRetries: n.maxRetries ?? 0, timeoutMs: n.timeoutMs ?? 30 * 60_000, handoffId: n.handoffId, chat: n.chat, steers: n.steers, createdAt: Date.now() };
    this.#tasks.set(t.id, t); this.#update(t, {}); this.kick(); return t;
  }
  /** Sends a message to an agent. A running chat is interrupted and told what it was doing; its session keeps the history. */
  chat(agentId: string, text: string): Task {
    const waiting = [...this.#tasks.values()].find((t) => t.agentId === agentId && t.chat && t.status === 'queued'); if (waiting) { this.#update(waiting, { prompt: `${waiting.prompt}\n${text}` }); return waiting; }
    const now = this.runningFor(agentId); const steers = now && (now.steers ? `${now.steers}. Then: ${now.prompt}` : now.prompt).slice(-600);
    const t = this.create({ agentId, prompt: text, chat: true, steers }); if (now) this.cancel(now.id, REDIRECTED); return t;
  }
  cancel(id: string, why = 'Cancelled by the user'): Task {
    const t = this.get(id); const run = this.#running.get(id);
    if (run) run.abort(why); else if (t.status === 'queued') this.#update(t, { status: 'cancelled', error: why, waitingOn: undefined, endedAt: Date.now() });
    this.kick(); return t;
  }
  cancelRunning(why: string) { for (const id of this.#running.keys()) this.cancel(id, why); }
  retry(id: string): Task {
    const t = this.get(id); if (!TERMINAL_TASK_STATES.includes(t.status) || t.status === 'succeeded') throw new TufyError('bad_state', 'Only stopped or failed tasks can be retried');
    this.#update(t, { status: 'queued', attempt: 0, error: undefined, result: undefined, endedAt: undefined, startedAt: undefined, conflicts: undefined }); this.kick(); return t;
  }
  remove(id: string) {
    if (this.#running.has(id)) throw new TufyError('bad_state', 'Cancel the task first');
    const user = [...this.#tasks.values()].find((t) => t.status === 'queued' && t.dependsOn.includes(id)); if (user) throw new TufyError('bad_state', `"${user.title}" still depends on this task`);
    this.#tasks.delete(id); this.#d.remove(id); this.onRemoved.emit(id);
  }
  previewHandoff(taskId: string) { const t = this.get(taskId); if (t.status === 'queued' || t.status === 'running') throw new TufyError('bad_state', 'Wait until the task has ended'); return buildHandoff(t, this.#d.agent(t.agentId)?.name ?? 'a removed agent'); }
  sendHandoff(h: HandoffPackage, agentId: string, instructions: string, access: 'read' | 'write' = 'write') {
    const from = this.get(h.fromTaskId); const pkg = { ...h, id: newId('hand'), toAgentId: agentId, createdAt: Date.now() }; if (!this.#d.agent(agentId)) throw new TufyError('not_found', 'Agent not found');
    this.#d.saveHandoff(pkg); this.onHandoff.emit(pkg); return this.create({ prompt: instructions, agentId, cwd: from.cwd, access, handoffId: pkg.id });
  }

  kick() { if (this.#scheduled || this.#closed) return; this.#scheduled = true; setImmediate(() => { this.#scheduled = false; this.#schedule(); }); }
  async close() { this.#closed = true; for (const [, c] of this.#running) c.abort('Tufy is closing'); const end = Date.now() + 5000; while (this.#running.size && Date.now() < end) await new Promise((r) => setTimeout(r, 25)); }

  #schedule() {
    if (this.#closed) return; const queued = [...this.#tasks.values()].filter((t) => t.status === 'queued').sort((a, b) => a.createdAt - b.createdAt); const ahead: Task[] = [];
    for (const t of queued) {
      const why = this.#blockedBy(t, ahead);
      if (why === undefined) void this.#run(t); else { if (t.waitingOn !== why) this.#update(t, { waitingOn: why }); if (t.dependsOn.every((d) => this.#tasks.get(d)?.status === 'succeeded')) ahead.push(t); }
    }
  }
  #blockedBy(t: Task, ahead: Task[]): string | undefined {
    if (this.#paused && !t.chat) return 'The queue is paused';
    for (const d of t.dependsOn) { const dep = this.#tasks.get(d); if (!dep) return 'A task it depends on was removed'; if (dep.status !== 'succeeded') return TERMINAL_TASK_STATES.includes(dep.status) ? `"${dep.title}" ${dep.status}. Retry it, or cancel this task` : `Waiting for "${dep.title}"`; }
    const agent = this.#d.agent(t.agentId); if (!agent) return 'Its agent was removed'; if (!agent.available) return agent.why ?? `${agent.name} is not available`;
    const busy = this.runningFor(t.agentId); if (busy) return `${agent.name} is working on "${busy.title}"`;
    const clash = (o: Task) => (o.access === 'write' || t.access === 'write') && overlaps(o.cwd, t.cwd);
    const holder = [...this.#running.keys()].map((id) => this.get(id)).find(clash); if (holder) return `"${holder.title}" is using this folder`;
    // Older waiting writers keep their place, so readers cannot starve them.
    const first = ahead.find((o) => o.access === 'write' && clash(o) && o.agentId !== t.agentId && this.#d.agent(o.agentId)?.available); if (first) return `"${first.title}" is next for this folder`;
    if (this.#running.size >= this.#d.maxParallel()) return 'Too many tasks are running';
    const wait = this.#notBefore.get(t.id) ?? 0; if (wait > Date.now()) return 'Waiting before the next try';
    return undefined;
  }

  async #run(t: Task) {
    const abort = new AbortController(); this.#running.set(t.id, abort); let timedOut = false;
    this.#update(t, { status: 'running', attempt: t.attempt + 1, waitingOn: undefined, startedAt: Date.now(), endedAt: undefined, error: undefined });
    const timer = setTimeout(() => { timedOut = true; abort.abort('timeout'); }, t.timeoutMs); const stream = this.#stream(t); let retry = false;
    try {
      const before = await snapshot(t.cwd); const prompt = await this.#prompt(t, stream.push);
      const out = await this.#d.run(t.agentId, t, { prompt, cwd: t.cwd, access: t.access, signal: abort.signal }, stream.push);
      stream.flush(); const filesChanged = await changes(before, await snapshot(t.cwd));
      if (filesChanged === undefined) stream.push({ type: 'notice', level: 'warn', text: 'This folder is too large to track file changes' });
      if (t.access === 'read' && filesChanged?.length) stream.push({ type: 'notice', level: 'warn', text: `This was a read-only task, but ${filesChanged.length} file(s) changed while it ran: ${filesChanged.slice(0, 5).map((f) => f.path).join(', ')}` });
      else if (filesChanged?.length && this.#d.hadApproval?.(t.id) === false) stream.push({ type: 'notice', level: 'warn', text: `${filesChanged.length} file(s) changed without Tufy being asked. This agent applies its own permission settings` });
      const result = this.#d.redact(out.text).slice(-200_000);
      if (timedOut) this.#update(t, { status: 'failed', error: `Stopped after ${Math.round(t.timeoutMs / 1000)} seconds`, result, filesChanged });
      else if (out.status === 'interrupted') this.#update(t, { status: 'cancelled', error: String(abort.signal.reason ?? 'Interrupted'), result, filesChanged });
      else this.#update(t, { status: 'succeeded', result, filesChanged });
    } catch (e) {
      const error = timedOut ? `Stopped after ${Math.round(t.timeoutMs / 1000)} seconds` : this.#d.redact(errorMessage(e)); stream.push({ type: 'notice', level: 'error', text: error });
      retry = !timedOut && !abort.signal.aborted && (e as { transient?: boolean }).transient === true && t.attempt <= t.maxRetries;
      if (retry) {
        const ms = (this.#d.retryDelayMs ?? ((a) => 2000 * 2 ** (a - 1)))(t.attempt); this.#notBefore.set(t.id, Date.now() + ms); setTimeout(() => this.kick(), ms + 5);
        this.#update(t, { status: 'queued', error, waitingOn: 'Waiting before the next try' });
      } else this.#update(t, { status: abort.signal.aborted && !timedOut ? 'cancelled' : 'failed', error });
    } finally {
      clearTimeout(timer); stream.flush(); this.#running.delete(t.id); if (!retry) { this.#notBefore.delete(t.id); this.#update(t, { endedAt: Date.now() }); } this.kick();
    }
  }

  async #prompt(t: Task, push: (e: AgentEvent) => void) {
    const parts: string[] = []; const given = t.handoffId ? this.#d.handoff(t.handoffId) : undefined; const conflicts: string[] = [];
    if (given) { parts.push(renderHandoff(given)); conflicts.push(...(await drift(given.relevantFiles.filter((f) => f.change !== 'referenced')))); }
    for (const id of t.dependsOn) {
      const dep = this.get(id); const h = buildHandoff(dep, this.#d.agent(dep.agentId)?.name ?? 'a removed agent', t.agentId);
      // A sibling dependency that ran later may have changed the same file on purpose; that is still worth telling the next agent.
      conflicts.push(...(await drift(h.relevantFiles))); this.#d.saveHandoff(h); this.onHandoff.emit(h); parts.push(renderHandoff(h));
    }
    const c = [...new Set(conflicts)];
    if (c.length) { this.#update(t, { conflicts: c }); push({ type: 'notice', level: 'warn', text: `Changed since the earlier task finished: ${c.join(', ')}` }); parts.push(`These files changed after the handoff was written, so read them again first:\n${c.map((x) => `- ${x}`).join('\n')}`); }
    if (t.chat) parts.push(CHAT_INSTRUCTIONS); if (t.steers) parts.push(`You were interrupted while working on: ${t.steers}\nThe user just said the message below. If it is a question or a remark, answer it and carry on with that work. If it changes the work, follow the change.`);
    parts.push(t.prompt); if (t.access === 'read') parts.push('This is a read-only task. Do not change any files.');
    if ([...this.#tasks.values()].some((x) => x.dependsOn.includes(t.id))) parts.push(REPORT_INSTRUCTIONS.trim());
    return parts.join('\n\n');
  }

  /** Merges token-sized deltas so storage and clients see a few larger events. */
  #stream(t: Task) {
    let buf: { type: 'text' | 'thinking'; text: string } | undefined; let timer: NodeJS.Timeout | undefined;
    const write = (e: AgentEvent) => { try { this.onEvent.emit({ record: this.#d.appendEvent(t.id, e), agentId: t.agentId }); } catch (err) { this.#d.log.error('event not stored', { error: errorMessage(err) }); } };
    const flush = () => { clearTimeout(timer); timer = undefined; if (buf) { const b = buf; buf = undefined; write(b); } };
    const push = (e: AgentEvent) => {
      if (e.type === 'text' || e.type === 'thinking') { if (buf && buf.type !== e.type) flush(); if (buf) buf.text += e.text; else buf = { ...e }; if (buf.text.length > 4000) flush(); else timer ??= setTimeout(flush, 80); } else { flush(); write(e); }
    };
    return { push, flush };
  }
  #update(t: Task, p: Partial<Task>) { Object.assign(t, p); this.#d.save(t); this.onTask.emit({ ...t }); }
}
