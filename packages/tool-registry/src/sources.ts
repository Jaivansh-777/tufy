import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { z } from 'zod';
import { type CliToolSpec, type HttpToolSpec, type JsonObject, type Logger, type ToolContent, type ToolResult, type ToolSourceConfig, type ToolSourceStatus, Emitter, TufyError, childEnv, errorMessage, withTimeout } from '@tufy/shared';
import { type Tool, type ToolRegistry, textResult } from './registry.ts';

const rec = z.record(z.string(), z.string());
const base = { id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,30}$/, 'Use lowercase letters, digits and dashes'), name: z.string().min(1), enabled: z.boolean() };
const toolName = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
export const sourceSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('mcp-stdio'), command: z.string().min(1), args: z.array(z.string()), env: rec.optional(), cwd: z.string().optional() }),
  z.object({ ...base, type: z.literal('mcp-http'), url: z.url({ protocol: /^https?$/ }), headers: rec.optional() }),
  z.object({ ...base, type: z.literal('http'), tools: z.array(z.object({ name: toolName, description: z.string(), method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']), url: z.string(), headers: rec.optional(), inputSchema: z.record(z.string(), z.unknown()), timeoutMs: z.number().int().positive().optional() })) }),
  z.object({ ...base, type: z.literal('cli'), tools: z.array(z.object({ name: toolName, description: z.string(), command: z.string().min(1), args: z.array(z.string()), inputSchema: z.record(z.string(), z.unknown()), timeoutMs: z.number().int().positive().optional(), risk: z.enum(['low', 'medium', 'high', 'critical']).optional() })) }),
]);

export function externalToolId(source: string, tool: string) {
  const id = `${source}_${tool}`.replace(/[^A-Za-z0-9_-]/g, '_');
  return id.length <= 64 ? id : `${id.slice(0, 55)}_${createHash('sha256').update(id).digest('hex').slice(0, 8)}`;
}

export interface SourceDeps {
  registry: ToolRegistry; log: Logger;
  resolveSecrets(v: Record<string, string>): Promise<Record<string, string>>;
  exec(command: string, args: string[], o: { cwd?: string; timeoutMs: number; signal: AbortSignal }): Promise<{ stdout: string; stderr: string; exitCode: number | null; timedOut: boolean }>;
}
interface Entry { status: ToolSourceStatus; client?: Client; retry?: NodeJS.Timeout; attempts: number; gen: number }

/** Connects MCP servers, HTTP APIs and CLI commands, and keeps the registry in step with them. */
export class ToolSources {
  readonly onChange = new Emitter<void>();
  #entries = new Map<string, Entry>(); #d: SourceDeps; #closed = false;
  constructor(d: SourceDeps) { this.#d = d; }

  list() { return [...this.#entries.values()].map((e) => e.status); }

  async set(config: ToolSourceConfig, origin: 'user' | 'plugin' = 'user'): Promise<ToolSourceStatus> {
    const old = this.#entries.get(config.id);
    if (old && old.status.origin !== origin) throw new TufyError('duplicate', `The id ${config.id} is already used by a ${old.status.origin} source`);
    if (['builtin', 'browser', 'computer'].includes(config.id)) throw new TufyError('duplicate', `The id ${config.id} is reserved`);
    if (old) await this.#stop(old);
    const e: Entry = { status: { config, origin, state: config.enabled ? 'connecting' : 'disabled', toolCount: 0 }, attempts: 0, gen: 0 };
    this.#entries.set(config.id, e);
    if (config.enabled) await this.#start(e); else this.onChange.emit();
    return e.status;
  }
  async reconnect(id: string) { const e = this.#entries.get(id); if (!e) throw new TufyError('not_found', 'Tool source not found'); await this.#stop(e); e.attempts = 0; if (e.status.config.enabled) await this.#start(e); return e.status; }
  async remove(id: string) { const e = this.#entries.get(id); if (!e) return; await this.#stop(e); this.#entries.delete(id); this.onChange.emit(); }
  async closeAll() { this.#closed = true; await Promise.all([...this.#entries.values()].map((e) => this.#stop(e))); }

  async #stop(e: Entry) { e.gen++; clearTimeout(e.retry); const c = e.client; e.client = undefined; this.#d.registry.unregisterSource(e.status.config.id); await c?.close().catch(() => {}); }

  async #start(e: Entry) {
    const c = e.status.config; const gen = ++e.gen; this.#update(e, { state: 'connecting', error: undefined });
    try {
      const tools = c.type === 'http' ? c.tools.map((t) => this.#http(c.id, c.name, t)) : c.type === 'cli' ? c.tools.map((t) => this.#cli(c.id, c.name, t)) : await this.#mcp(e, gen);
      if (gen !== e.gen) return;
      this.#d.registry.unregisterSource(c.id); this.#d.registry.register(tools); this.#update(e, { state: 'connected', toolCount: tools.length });
    } catch (err) {
      if (gen !== e.gen) return;
      const client = e.client; e.client = undefined; void client?.close().catch(() => {});
      this.#update(e, { state: 'error', error: errorMessage(err), toolCount: 0 }); this.#d.log.warn('tool source failed', { id: c.id, error: errorMessage(err) });
      if (e.attempts > 0) this.#schedule(e);
    }
  }
  /** Backs off from 1s to 16s and gives up after five tries until the user reconnects. */
  #schedule(e: Entry) { if (this.#closed || e.attempts >= 5) return; e.retry = setTimeout(() => void this.#start(e), 1000 * 2 ** e.attempts++); }
  #update(e: Entry, p: Partial<ToolSourceStatus>) { e.status = { ...e.status, ...p }; this.onChange.emit(); }

  async #mcp(e: Entry, gen: number): Promise<Tool[]> {
    const c = e.status.config; if (c.type !== 'mcp-stdio' && c.type !== 'mcp-http') return [];
    const client = new Client({ name: 'tufy', version: '0.1.0' }); e.client = client;
    const transport = c.type === 'mcp-stdio'
      ? new StdioClientTransport({ command: c.command, args: c.args, cwd: c.cwd, env: childEnv(await this.#d.resolveSecrets(c.env ?? {})), stderr: 'ignore' })
      : new StreamableHTTPClientTransport(new URL(c.url), { requestInit: { headers: await this.#d.resolveSecrets(c.headers ?? {}) } });
    await withTimeout(client.connect(transport), 30_000, `Connecting to ${c.name}`);
    const since = Date.now();
    client.onclose = () => {
      if (gen !== e.gen || this.#closed) return;
      this.#d.registry.unregisterSource(c.id); this.#update(e, { state: 'error', error: 'The connection closed', toolCount: 0 });
      if (Date.now() - since > 60_000) e.attempts = 0;
      this.#schedule(e);
    };
    e.status.server = [client.getServerVersion()?.name, client.getServerVersion()?.version].filter(Boolean).join(' ');
    const found: Tool[] = []; let cursor: string | undefined;
    do {
      const page = await client.listTools({ cursor }, { timeout: 20_000 }); cursor = page.nextCursor;
      for (const t of page.tools) found.push({
        id: externalToolId(c.id, t.name), name: t.title ?? t.name, description: t.description ?? '', source: c.id, inputSchema: t.inputSchema as JsonObject, outputSchema: t.outputSchema as JsonObject | undefined, timeoutMs: 120_000,
        // Hints such as readOnlyHint come from the server and are not trusted, so every call needs a decision.
        permission: { capability: 'mcp.call', risk: 'medium' },
        permissions: (i) => [{ capability: 'mcp.call', resource: `${c.id}/${t.name}`, summary: `Use ${t.name} from ${c.name}`, detail: JSON.stringify(i, null, 2).slice(0, 4000) }],
        execute: async (i, ctx) => {
          const r = await client.callTool({ name: t.name, arguments: i }, undefined, { signal: ctx.signal, timeout: 120_000 });
          const content = (Array.isArray(r.content) ? r.content : []).map((x: any): ToolContent => (x.type === 'text' ? { type: 'text', text: x.text } : x.type === 'image' ? { type: 'image', mimeType: x.mimeType, data: x.data } : { type: 'text', text: JSON.stringify(x).slice(0, 20_000) }));
          return { content, isError: !!r.isError, structured: r.structuredContent } satisfies ToolResult;
        },
      });
    } while (cursor && found.length < 1000);
    return found;
  }

  #http(source: string, sourceName: string, t: HttpToolSpec): Tool {
    const origin = /^https?:\/\/[^/?#]+/.exec(t.url)?.[0]; if (!origin || origin.includes('{')) throw new TufyError('bad_tool', `${t.name}: the URL needs a fixed http(s) host`);
    const build = (i: JsonObject) => {
      const used = new Set<string>(); const url = t.url.replace(/\{(\w+)\}/g, (_, k: string) => { used.add(k); return encodeURIComponent(String(i[k] ?? '')).replace(/^\.+$/, ''); });
      return { url, rest: Object.fromEntries(Object.entries(i).filter(([k]) => !used.has(k))) };
    };
    return {
      id: externalToolId(source, t.name), name: t.name, description: t.description, source, inputSchema: t.inputSchema, timeoutMs: t.timeoutMs ?? 30_000, permission: { capability: 'network.request', risk: t.method === 'GET' ? 'medium' : 'high' },
      permissions: (i) => { const b = build(i); return [{ capability: 'network.request', resource: b.url, summary: `${t.method} request through ${sourceName}`, detail: t.method === 'GET' ? undefined : JSON.stringify(b.rest, null, 2).slice(0, 4000) }]; },
      execute: async (i, ctx) => {
        const b = build(i); const body = t.method !== 'GET' && Object.keys(b.rest).length ? JSON.stringify(b.rest) : undefined;
        const res = await fetch(b.url, { method: t.method, redirect: 'manual', signal: ctx.signal, body, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(await this.#d.resolveSecrets(t.headers ?? {})) } });
        const text = (await res.text()).slice(0, 200_000); return { ...textResult(`HTTP ${res.status}\n${text}`, { status: res.status, body: text }), isError: !res.ok };
      },
    };
  }

  #cli(source: string, sourceName: string, t: CliToolSpec): Tool {
    const build = (i: JsonObject) => t.args.flatMap((a) => {
      const whole = /^\{(\w+)\}$/.exec(a); if (whole && i[whole[1]!] === undefined) return [];
      const v = a.replace(/\{(\w+)\}/g, (_, k: string) => String(i[k] ?? ''));
      if (whole && v.startsWith('-')) throw new TufyError('bad_input', `${whole[1]} may not start with a dash`); return [v];
    });
    const show = (argv: string[]) => [t.command, ...argv].map((x) => (/^[\w@%+=:,./-]+$/.test(x) ? x : `'${x.replaceAll("'", "'\\''")}'`)).join(' ');
    return {
      id: externalToolId(source, t.name), name: t.name, description: t.description, source, inputSchema: t.inputSchema, timeoutMs: (t.timeoutMs ?? 60_000) + 5000, permission: { capability: 'terminal.exec', risk: t.risk ?? 'medium' },
      permissions: (i) => [{ capability: 'terminal.exec', resource: show(build(i)), summary: `Run ${t.name} from ${sourceName}` }],
      execute: async (i, ctx) => {
        const r = await this.#d.exec(t.command, build(i), { cwd: ctx.workspace, timeoutMs: t.timeoutMs ?? 60_000, signal: ctx.signal });
        return { ...textResult([r.stdout, r.stderr && `[stderr]\n${r.stderr}`, `[exit code ${r.exitCode}]`].filter(Boolean).join('\n'), r), isError: r.exitCode !== 0 };
      },
    };
  }
}

const manifestSchema = z.object({ name: z.string().min(1), description: z.string().default(''), version: z.string().default('0.0.0'), source: z.record(z.string(), z.unknown()) });

/** Plugins are declarative: a folder with `tufy-plugin.json` that describes one tool source. No plugin code runs inside Tufy. */
export function discoverPlugins(dirs: string[], log: Logger): ToolSourceConfig[] {
  const out: ToolSourceConfig[] = [];
  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      const root = path.join(dir, d.name); const file = path.join(root, 'tufy-plugin.json'); if (!d.isDirectory() || !existsSync(file)) continue;
      try {
        const m = manifestSchema.parse(JSON.parse(readFileSync(file, 'utf8').replaceAll('${pluginDir}', JSON.stringify(root).slice(1, -1))));
        out.push(sourceSchema.parse({ ...m.source, id: d.name, name: m.name, enabled: false }) as ToolSourceConfig);
      } catch (e) { log.warn('plugin manifest rejected', { file, error: errorMessage(e) }); }
    }
  }
  return out;
}
