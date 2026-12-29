import { homedir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { type Api, type HandoffPackage, type Method, type ProviderConfig, type ToolSourceConfig, TufyError, newId } from '@tufy/shared';
import { sourceSchema } from '@tufy/tool-registry';
import type { Core } from './core.ts';

type Entry<M extends Method> = { schema: z.ZodType; run(p: Api[M]['params'], c: Core): Promise<Api[M]['result']> | Api[M]['result'] };
const none = z.object({}); const id = z.object({ id: z.string() }); const s = z.string(); const text = z.string().min(1); const access = z.enum(['read', 'write']); const envMap = z.record(s, s); const obj = z.record(s, z.unknown());
const absolute = z.string().refine((p) => path.isAbsolute(p), 'Use a full path'); const list = z.array(s.max(20_000)).max(500);
const handoff = z.object({ id: s, fromTaskId: s, fromAgent: s, toAgentId: s.optional(), createdAt: z.number(), originalTask: s, currentState: s, relevantFiles: z.array(z.object({ path: s, sha256: s.optional(), change: z.enum(['added', 'modified', 'deleted', 'referenced']) })), agentOutput: s, decisions: list, remainingWork: list, knownErrors: list, reported: z.boolean() });
const hosts = z.array(z.string().trim().min(1).max(253)).max(1000); const size = { cols: z.number().int().min(2).max(1000), rows: z.number().int().min(1).max(1000) };

export const methods: { [M in Method]: Entry<M> } = {
  'system.health': { schema: none, run: (_, c) => c.health() },
  'system.stop': { schema: none, run: (_, c) => c.emergencyStop() },
  'system.release': { schema: none, run: (_, c) => c.release() },
  'settings.get': { schema: none, run: (_, c) => c.settings },
  'settings.set': { schema: z.object({ approvals: z.enum(['auto', 'ask']), chatAgent: z.string(), approvalTimeoutSec: z.number().int().min(10).max(3600), allowedPaths: z.array(absolute), networkMode: z.enum(['ask', 'allowlist', 'open']), allowedHosts: hosts, blockedHosts: hosts, maxParallelTasks: z.number().int().min(1).max(16) }).partial(), run: (p, c) => c.setSettings(p) },

  'agents.adapters': { schema: none, run: (_, c) => c.agents.adapters() },
  'agents.list': { schema: none, run: (_, c) => c.agents.list() },
  'agents.save': { schema: z.object({ id: s.optional(), name: z.string().trim().min(1).max(60), kind: text, cwd: text, command: s.optional(), args: z.array(s).optional(), env: envMap.optional(), model: s.optional(), options: obj.optional(), exposeTools: z.boolean().optional() }), run: (p, c) => c.agents.save(p) },
  'agents.remove': { schema: id, run: (p, c) => c.agents.remove(p.id) },
  'agents.connect': { schema: id, run: (p, c) => c.agents.connect(p.id) },
  'agents.disconnect': { schema: id, run: (p, c) => c.agents.disconnect(p.id) },
  'agents.interrupt': { schema: id, run: (p, c) => { const t = c.orchestrator.runningFor(p.id); if (t) c.orchestrator.cancel(t.id, 'Interrupted by the user'); } },
  'agents.health': { schema: id, run: (p, c) => c.agents.health(p.id) },

  'tasks.list': { schema: none, run: (_, c) => c.orchestrator.list() },
  'tasks.create': { schema: z.object({ prompt: text, agentId: s, title: s.optional(), cwd: absolute.optional(), access: access.optional(), dependsOn: z.array(s).optional(), maxRetries: z.number().int().min(0).max(10).optional(), timeoutMs: z.number().int().min(1000).max(86_400_000).optional(), handoffId: s.optional() }), run: (p, c) => c.orchestrator.create(p) },
  'chat.send': { schema: z.object({ text, agentId: s.optional() }), run: (p, c) => c.chat(p.text, p.agentId) },
  'chat.prepare': { schema: none, run: (_, c) => c.prepareChat() },
  'setup.status': { schema: none, run: (_, c) => c.setup.status() },
  'setup.install': { schema: z.object({ what: z.enum(['opencode', 'voice']) }), run: (p, c) => c.setup.install(p.what) },
  'setup.connect': { schema: z.object({ preset: text, provider: z.enum(['anthropic', 'openai', 'google', 'openrouter']).optional(), key: z.string().trim().min(8).max(500).optional() }), run: (p, c) => c.connectFirst(p) },
  'voice.status': { schema: none, run: (_, c) => c.voice.status() },
  'voice.start': { schema: none, run: (_, c) => c.voice.start() },
  'voice.transcribe': { schema: z.object({ pcm: z.string().max(4_000_000) }), run: (p, c) => c.voice.transcribe(p.pcm) },
  'voice.speak': { schema: z.object({ text: z.string().min(1).max(600) }), run: (p, c) => c.voice.speak(p.text) },
  'voice.hush': { schema: none, run: (_, c) => c.voice.hush() },
  'chrome.status': { schema: none, run: (_, c) => c.chrome.status() },
  'tasks.cancel': { schema: id, run: (p, c) => c.orchestrator.cancel(p.id) },
  'tasks.retry': { schema: id, run: (p, c) => c.orchestrator.retry(p.id) },
  'tasks.remove': { schema: id, run: (p, c) => c.orchestrator.remove(p.id) },
  'tasks.events': { schema: z.object({ taskId: s.optional(), agentId: s.optional(), limit: z.number().int().min(1).max(5000).optional() }), run: (p, c) => c.store.events(p.taskId ? [p.taskId] : c.orchestrator.list().filter((t) => t.agentId === p.agentId).slice(0, 50).map((t) => t.id), p.limit ?? 2000) },
  'queue.pause': { schema: z.object({ paused: z.boolean() }), run: (p, c) => { c.orchestrator.setPaused(p.paused); c.events.emit({ type: 'system', health: c.health() }); } },
  'handoffs.list': { schema: none, run: (_, c) => c.store.all<HandoffPackage>('handoff').reverse().slice(0, 200) },
  'handoffs.preview': { schema: z.object({ taskId: s }), run: (p, c) => c.orchestrator.previewHandoff(p.taskId) },
  'handoffs.send': { schema: z.object({ handoff, agentId: s, instructions: text, access: access.optional() }), run: (p, c) => c.orchestrator.sendHandoff(p.handoff, p.agentId, p.instructions, p.access) },

  'approvals.list': { schema: none, run: (_, c) => c.engine.pending },
  'approvals.answer': { schema: z.object({ id: s, answer: z.enum(['allow-once', 'allow-session', 'allow-always', 'deny']) }), run: (p, c) => c.engine.answer(p.id, p.answer) },
  'rules.list': { schema: none, run: (_, c) => c.engine.rules },
  'rules.add': { schema: z.object({ effect: z.enum(['allow', 'ask', 'deny']), actor: text, capability: text, resource: text, scope: z.enum(['session', 'persistent']), note: s.optional() }), run: (p, c) => c.engine.addRule(p) },
  'rules.remove': { schema: id, run: (p, c) => c.engine.removeRule(p.id) },
  'audit.list': { schema: z.object({ limit: z.number().int().min(1).max(5000).optional() }), run: (p, c) => c.store.audit(p.limit ?? 300) },

  'tools.list': { schema: none, run: (_, c) => c.registry.list() },
  'tools.executions': { schema: none, run: (_, c) => c.registry.executions },
  'tools.setEnabled': { schema: z.object({ id: s, enabled: z.boolean() }), run: (p, c) => { c.registry.setEnabled(p.id, p.enabled); c.store.put('settings', 'disabledTools', c.registry.disabled); } },
  'tools.call': { schema: z.object({ id: s, input: obj }), run: (p, c) => c.registry.call(p.id, p.input, { actor: { type: 'user' }, workspace: homedir() }) },
  'sources.list': { schema: none, run: (_, c) => c.sources.list() },
  'sources.save': { schema: z.object({ config: sourceSchema }), run: (p, c) => c.saveSource(p.config as ToolSourceConfig) },
  'sources.remove': { schema: id, run: (p, c) => c.removeSource(p.id) },
  'sources.reconnect': { schema: id, run: (p, c) => c.sources.reconnect(p.id) },

  'providers.list': { schema: none, run: (_, c) => c.providers() },
  'providers.save': {
    schema: z.object({ config: z.object({ id: s, kind: z.enum(['openai', 'anthropic', 'google', 'openai-compatible', 'ollama', 'custom-http']), name: z.string().trim().min(1), baseUrl: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]).optional(), secret: s.optional(), envVar: s.optional(), defaultModel: s.optional(), options: obj.optional() }), apiKey: s.optional() }),
    run: (p, c) => { const config: ProviderConfig = { ...p.config, id: p.config.id || newId('prov') }; if (p.apiKey) { config.secret ??= `provider.${config.id}`; c.secrets.set(config.secret, p.apiKey.trim()); } c.store.put('provider', config.id, config); return c.providers().find((x) => x.config.id === config.id)!; },
  },
  'providers.remove': { schema: id, run: (p, c) => { const x = c.store.get<ProviderConfig>('provider', p.id); if (x?.secret === `provider.${p.id}`) c.secrets.remove(x.secret); c.store.delete('provider', p.id); } },
  'providers.models': { schema: id, run: (p, c) => c.provider(p.id).listModels(AbortSignal.timeout(15_000)) },
  'providers.test': {
    schema: z.object({ id: s, model: s.optional() }),
    run: async (p, c) => { const v = c.provider(p.id); const model = p.model || v.config.defaultModel || (await v.listModels(AbortSignal.timeout(15_000)))[0]; if (!model) throw new TufyError('no_model', 'This provider lists no models'); const t = Date.now(); const r = await v.generate({ model, messages: [{ role: 'user', content: 'Reply with the word ready.' }], maxTokens: 256, signal: AbortSignal.timeout(90_000) }); return { text: r.text.trim().slice(0, 500), ms: Date.now() - t }; },
  },
  'secrets.list': { schema: none, run: (_, c) => c.secrets.names() },
  'secrets.set': { schema: z.object({ name: text, value: text }), run: (p, c) => c.secrets.set(p.name, p.value) },
  'secrets.remove': { schema: z.object({ name: s }), run: (p, c) => c.secrets.remove(p.name) },

  'terminals.list': { schema: none, run: (_, c) => c.terminals.list() },
  'terminals.create': { schema: z.object({ command: s.optional(), args: z.array(s).optional(), cwd: s.optional(), title: s.optional(), cols: size.cols.optional(), rows: size.rows.optional() }), run: (p, c) => { const t = c.terminals.create(p); c.store.appendAudit({ at: Date.now(), actor: 'user', capability: 'terminal.open', resource: [t.command, ...t.args].join(' '), decision: 'info', reason: `opened in ${t.cwd}` }); return t; } },
  'terminals.snapshot': { schema: id, run: (p, c) => c.terminals.snapshot(p.id) },
  'terminals.write': { schema: z.object({ id: s, data: s.max(1_000_000) }), run: (p, c) => c.terminals.write(p.id, p.data) },
  'terminals.resize': { schema: z.object({ id: s, ...size }), run: (p, c) => c.terminals.resize(p.id, p.cols, p.rows) },
  'terminals.interrupt': { schema: id, run: (p, c) => c.terminals.interrupt(p.id) },
  'terminals.close': { schema: id, run: (p, c) => c.terminals.close(p.id) },

  'browser.sessions': { schema: none, run: (_, c) => c.browser.list() },
  'browser.open': { schema: z.object({ name: s.optional(), headless: z.boolean().optional() }), run: (p, c) => c.browser.open(p) },
  'browser.close': { schema: id, run: (p, c) => c.browser.close(p.id) },
  'browser.navigate': { schema: z.object({ sessionId: s, url: s, newTab: z.boolean().optional() }), run: async (p, c) => (await c.browser.navigate(p.sessionId, /^[a-z]+:\/\//i.test(p.url) ? p.url : `https://${p.url}`, p.newTab)).info },
  'browser.screenshot': { schema: z.object({ sessionId: s }), run: (p, c) => c.browser.screenshot(p.sessionId) },

  'computer.status': { schema: none, run: (_, c) => c.computer.status() },
  'computer.control': { schema: z.object({ control: z.enum(['agents', 'human', 'paused']) }), run: (p, c) => { if (p.control === 'agents' && c.engine.stopped) throw new TufyError('stopped', 'Emergency stop is active'); return c.computer.setControl(p.control); } },
  'computer.screenshot': { schema: none, run: (_, c) => c.computer.screenshot() },
  'computer.windows': { schema: none, run: async (_, c) => (await c.computer.desktop()).windows },
  'computer.record': { schema: z.object({ on: z.boolean() }), run: (p, c) => c.computer.record(p.on) },
};
