import type { IncomingMessage, ServerResponse } from 'node:http';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { type JsonObject, type Redactor, type Task, errorMessage } from '@tufy/shared';
import type { ToolRegistry } from '@tufy/tool-registry';
import type { Agents } from './agents.ts';

const INSTRUCTIONS = "These tools act on the user's real computer. For anything on the web, use the chrome_ tools first: they work in the user's own Chrome with their accounts, and every call returns the page, so do not read it again. If they say Chrome is not connected, use computer_open to show the user a site or a search, and the browser_ tools when you must read or operate a page yourself. To open an app use computer_open. Use the other computer_ tools to work inside desktop applications.";
const WRITES = new Set(['fs_write']);
/** Models used to other browser tools send the ref as `id`, or add a description. Refusing that costs a whole extra turn. */
const forgive = (tool: string, input: JsonObject): JsonObject => { if (!/^(chrome|browser)_/.test(tool)) return input; const { element: _, id, ...rest } = input; return typeof id === 'string' && rest.ref === undefined ? { ...rest, ref: id } : id === undefined ? rest : { ...rest, id }; };

/** Serves Tufy's tools to connected agents. The bearer token identifies the agent, and calls only work while it has a running task. */
export function mcpEndpoint(d: { agents: Agents; registry: ToolRegistry; signal(taskId: string): AbortSignal | undefined; redactor: Redactor; /** The user's own Chrome is connected, so agents should not open a second browser. */ chrome(): boolean }) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1]; const agent = token ? d.agents.byToken(token) : undefined;
    if (!agent) { res.writeHead(401).end(); return; }
    if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST' }).end(); return; }
    const server = new Server({ name: 'tufy', version: '0.1.0' }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
    server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: d.registry.list().filter((t) => t.enabled && !(t.source === 'browser' && d.chrome())).map((t) => ({ name: t.id, description: `${t.description}`.slice(0, 1000), inputSchema: { ...t.inputSchema, type: 'object' as const } })) }));
    server.setRequestHandler(CallToolRequestSchema, async (r, extra) => {
      const fail = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] }); const task: Task | undefined = agent.task; const stop = task && d.signal(task.id);
      if (!task || !stop) return fail('Tufy tools only work while you are running a task');
      if (task.access === 'read' && WRITES.has(r.params.name)) return fail('Denied: this is a read-only task');
      // Agents may have listed the tools before Chrome connected.
      if (r.params.name === 'browser_navigate' && d.chrome()) return fail("The user's own Chrome is connected. Use chrome_open instead, and the other chrome_ tools after it");
      try {
        const out = await d.registry.call(r.params.name, forgive(r.params.name, (r.params.arguments ?? {}) as JsonObject), { actor: { type: 'agent', id: agent.config.id, name: agent.config.name }, workspace: task.cwd, taskId: task.id, signal: AbortSignal.any([stop, extra.signal]) });
        return { content: out.content.map((c) => (c.type === 'text' ? { ...c, text: d.redactor.text(c.text) } : c)), isError: !!out.isError };
      } catch (e) { return fail(d.redactor.text(errorMessage(e))); }
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined }); res.on('close', () => { void transport.close(); void server.close(); });
    await server.connect(transport); await transport.handleRequest(req, res);
  };
}
