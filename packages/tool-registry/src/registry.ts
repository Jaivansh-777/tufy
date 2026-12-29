import { Ajv2020 } from 'ajv/dist/2020.js';
import { PermissionDeniedError, type PermissionRequest, type Risk, type ToolDescriptor, type ToolExecution, type ToolResult, type JsonObject, Emitter, TufyError, errorMessage, newId, withTimeout } from '@tufy/shared';

export interface ToolContext {
  actor: PermissionRequest['actor'];
  workspace?: string;
  taskId?: string;
  signal?: AbortSignal;
}
export type PermissionAsk = Pick<PermissionRequest, 'capability' | 'resource' | 'summary'> & { detail?: string; risk?: Risk };

export interface Tool {
  id: string; name: string; description: string; source: string;
  inputSchema: JsonObject; outputSchema?: JsonObject; timeoutMs?: number;
  permission: { capability: string; risk: Risk };
  /** What this specific call needs. Runs before execution and must not have side effects. */
  permissions(input: JsonObject, ctx: ToolContext): PermissionAsk[] | Promise<PermissionAsk[]>;
  execute(input: JsonObject, ctx: ToolContext & { signal: AbortSignal }): Promise<ToolResult>;
}

export const textResult = (text: string, structured?: unknown): ToolResult => ({ content: [{ type: 'text', text }], ...(structured === undefined ? {} : { structured }) });
export const TEXT_OUTPUT: JsonObject = { type: 'object', properties: { content: { type: 'array' }, isError: { type: 'boolean' } }, required: ['content'] };

type Require = (req: PermissionRequest, ctx: { workspace?: string }, signal?: AbortSignal) => Promise<void>;

export class ToolRegistry {
  readonly onChange = new Emitter<void>();
  readonly onExecution = new Emitter<ToolExecution>();
  #tools = new Map<string, Tool>(); #disabled: Set<string>; #require: Require; #ajv = new Ajv2020({ strict: false, allErrors: true, logger: false });
  #validators = new WeakMap<object, (v: unknown) => string | undefined>(); #recent: ToolExecution[] = [];

  constructor(require: Require, disabled: string[] = []) { this.#require = require; this.#disabled = new Set(disabled); }

  register(tools: Tool[]) {
    for (const t of tools) {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(t.id)) throw new TufyError('bad_tool', `Invalid tool id: ${t.id}`);
      if (this.#tools.has(t.id)) throw new TufyError('duplicate_tool', `Tool id already in use: ${t.id}`);
      this.#tools.set(t.id, t);
    }
    this.onChange.emit();
  }
  unregisterSource(source: string) { let n = 0; for (const [id, t] of this.#tools) if (t.source === source) { this.#tools.delete(id); n++; } if (n) this.onChange.emit(); }
  setEnabled(id: string, on: boolean) { if (!this.#tools.has(id)) throw new TufyError('not_found', 'Tool not found'); if (on) this.#disabled.delete(id); else this.#disabled.add(id); this.onChange.emit(); }
  get disabled() { return [...this.#disabled]; }
  get executions() { return [...this.#recent].reverse(); }

  list(): ToolDescriptor[] {
    return [...this.#tools.values()].map((t) => ({ id: t.id, name: t.name, description: t.description, source: t.source, inputSchema: t.inputSchema, outputSchema: t.outputSchema ?? TEXT_OUTPUT, permission: t.permission, timeoutMs: t.timeoutMs ?? 60_000, enabled: !this.#disabled.has(t.id) }));
  }

  async call(id: string, input: JsonObject, ctx: ToolContext): Promise<ToolResult> {
    const tool = this.#tools.get(id); if (!tool) throw new TufyError('not_found', `Unknown tool: ${id}`);
    if (this.#disabled.has(id)) throw new TufyError('disabled', `The tool ${id} is turned off`);
    const problem = this.#validate(tool.inputSchema, input); if (problem) throw new TufyError('bad_input', `Invalid input for ${id}: ${problem}`);
    const run: ToolExecution = { id: newId('run'), toolId: id, actor: ctx.actor.type === 'agent' ? ctx.actor.name : ctx.actor.type, status: 'awaiting-permission', startedAt: Date.now() };
    this.#recent.push(run); if (this.#recent.length > 200) this.#recent.shift();
    const set = (p: Partial<ToolExecution>) => { Object.assign(run, p); this.onExecution.emit({ ...run }); };
    set({});
    const abort = new AbortController(); const forward = () => abort.abort();
    ctx.signal?.addEventListener('abort', forward, { once: true }); if (ctx.signal?.aborted) abort.abort();
    try {
      const needs = await tool.permissions(input, ctx); set({ summary: needs.map((p) => p.summary).join(', ') || tool.name });
      for (const p of needs) await this.#require({ risk: tool.permission.risk, ...p, actor: ctx.actor, taskId: ctx.taskId }, { workspace: ctx.workspace }, abort.signal);
      set({ status: 'running' });
      // The clock starts after approval, so a slow human never times a tool out.
      const result = await withTimeout(tool.execute(input, { ...ctx, signal: abort.signal }), tool.timeoutMs ?? 60_000, id, () => abort.abort());
      set({ status: result.isError ? 'failed' : 'succeeded', endedAt: Date.now() });
      return result;
    } catch (e) {
      set({ status: e instanceof PermissionDeniedError ? 'denied' : (e as TufyError).code === 'timeout' ? 'timed-out' : 'failed', endedAt: Date.now(), error: errorMessage(e) });
      throw e;
    } finally { ctx.signal?.removeEventListener('abort', forward); }
  }

  #validate(schema: JsonObject, input: unknown): string | undefined {
    let v = this.#validators.get(schema);
    if (!v) {
      const { $schema: _s, $id: _i, ...rest } = schema;
      try { const f = this.#ajv.compile(rest); v = (x) => (f(x) ? undefined : this.#ajv.errorsText(f.errors, { dataVar: 'input' })); }
      // An external schema we cannot compile is left for its own server to check.
      catch { v = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? undefined : 'input must be an object'); }
      this.#validators.set(schema, v);
    }
    return v(input);
  }
}
