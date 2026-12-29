import path from 'node:path';
import type { AuthorizeRequest } from '@tufy/agent-runtime';

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
const clip = (v: unknown, n = 4000) => { const s = typeof v === 'string' ? v : JSON.stringify(v, null, 2) ?? ''; return s.length > n ? s.slice(0, n) + '\n[truncated]' : s; };

export type ToolIntent = 'read' | 'write' | 'execute' | 'fetch' | 'other';

/** Turns an agent's description of a tool call into the permission requests it needs. Input comes from the agent and is untrusted. */
export function toolRequests(agent: string, cwd: string, t: { name: string; intent: ToolIntent; input: Record<string, unknown>; paths?: string[]; title?: string }): AuthorizeRequest[] {
  const detail = clip(t.input); const base = { detail };
  const paths = [...new Set([...(t.paths ?? []), ...['file_path', 'filePath', 'path', 'notebook_path'].flatMap((k) => str(t.input[k]) ?? [])])].map((p) => path.resolve(cwd, p));
  switch (t.intent) {
    case 'execute': {
      const cmd = t.input.command ?? t.input.CommandLine ?? t.input.cmd;
      const resource = str(cmd) ?? (Array.isArray(cmd) ? cmd.join(' ') : undefined) ?? t.title ?? t.name;
      return [{ ...base, capability: 'agent.execute', resource, summary: `${agent} wants to run a command`, risk: 'medium' }];
    }
    case 'read': if (paths.length) return paths.map((p) => ({ ...base, capability: 'agent.read', resource: p, summary: `${agent} wants to read a file`, risk: 'low' as const })); break;
    case 'write': if (paths.length) return paths.map((p) => ({ ...base, capability: 'agent.write', resource: p, summary: `${agent} wants to change a file`, risk: 'medium' as const })); break;
    case 'fetch': { const url = str(t.input.url) ?? str(t.input.Url); if (url) return [{ ...base, capability: 'network.request', resource: url, summary: `${agent} wants to open a web address`, risk: 'medium' }]; break; }
    case 'other': break;
  }
  return [{ ...base, capability: 'agent.tool', resource: t.name, summary: `${agent} wants to use ${t.name}`, risk: 'medium' }];
}
