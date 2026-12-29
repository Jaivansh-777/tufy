import { useSyncExternalStore } from 'react';
import type { AdapterInfo, AgentSnapshot, Api, Approval, AuditEntry, ChromeStatus, SetupStatus, ComputerStatus, CoreEvent, HandoffPackage, Method, ProviderStatus, ServerMessage, Settings, SystemHealth, Task, TaskEventRecord, TerminalInfo, ToolDescriptor, ToolSourceStatus } from '@tufy/shared';
import type { Bridge } from '../preload/index.ts';
declare global { interface Window { tufy: Bridge } }

export interface State {
  link: 'starting' | 'connected' | 'lost' | 'failed'; linkError?: string;
  health?: SystemHealth; settings?: Settings; agents: AgentSnapshot[]; tasks: Task[]; events: Record<string, TaskEventRecord[]>; approvals: Approval[]; adapters: AdapterInfo[];
  tools: ToolDescriptor[]; sources: ToolSourceStatus[]; providers: ProviderStatus[]; terminals: TerminalInfo[]; handoffs: HandoffPackage[]; audit: AuditEntry[]; computer?: ComputerStatus; chrome?: ChromeStatus; setup?: SetupStatus; /** The latest thing an agent did. */ doing?: { text: string; at: number }; browserVersion: number; toasts: { id: number; text: string; tone: 'error' | 'ok' }[];
}
let state: State = { link: 'starting', agents: [], tasks: [], events: {}, approvals: [], adapters: [], tools: [], sources: [], providers: [], terminals: [], handoffs: [], audit: [], browserVersion: 0, toasts: [] };
const subs = new Set<() => void>(); let ws: WebSocket | undefined; let n = 0; const pending = new Map<number, { ok(v: any): void; no(e: Error): void }>(); const loaded = new Set<string>();
export const termData = new Set<(e: { id: string; data: string; offset: number }) => void>();
const set = (p: Partial<State>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export const useStore = <T,>(pick: (s: State) => T): T => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => pick(state));

export function call<M extends Method>(method: M, params: Api[M]['params'] = {} as Api[M]['params']): Promise<Api[M]['result']> {
  return new Promise((ok, no) => { if (ws?.readyState !== WebSocket.OPEN) return no(new Error('The core is not connected')); const id = ++n; pending.set(id, { ok, no }); ws.send(JSON.stringify({ type: 'call', id, method, params })); });
}
let toastId = 0;
export function toast(text: string, tone: 'error' | 'ok' = 'ok') { const id = ++toastId; set({ toasts: [...state.toasts, { id, text, tone }].slice(-4) }); if (tone === 'ok') setTimeout(() => dismiss(id), 3500); }
export const dismiss = (id: number) => set({ toasts: state.toasts.filter((t) => t.id !== id) });
/** Runs an action and shows its failure. Resolves to undefined when it failed. */
export async function act<T>(p: Promise<T>, done?: string): Promise<T | undefined> { try { const v = await p; if (done) toast(done); return v; } catch (e) { toast((e as Error).message, 'error'); return undefined; } }

const upsert = <T,>(list: T[], v: T, key: (x: T) => string) => { const i = list.findIndex((x) => key(x) === key(v)); return i < 0 ? [...list, v] : list.with(i, v); };
export async function loadEvents(taskId: string) { if (loaded.has(taskId)) return; loaded.add(taskId); try { const got = await call('tasks.events', { taskId }); const last = got.at(-1)?.seq ?? 0; set({ events: { ...state.events, [taskId]: [...got, ...(state.events[taskId] ?? []).filter((e) => e.seq > last)] } }); } catch { loaded.delete(taskId); } }
export const refresh = { setup: async () => set({ setup: await call('setup.status') }), providers: async () => set({ providers: await call('providers.list') }), adapters: async () => set({ adapters: await call('agents.adapters') }), settings: async () => set({ settings: await call('settings.get') }), tools: async () => { const [tools, sources] = await Promise.all([call('tools.list'), call('sources.list')]); set({ tools, sources }); } };

function apply(e: CoreEvent) {
  switch (e.type) {
    case 'agent': return set({ agents: upsert(state.agents, e.agent, (a) => a.config.id) });
    case 'agent.removed': return set({ agents: state.agents.filter((a) => a.config.id !== e.id) });
    case 'task': return set({ tasks: state.tasks.some((t) => t.id === e.task.id) ? upsert(state.tasks, e.task, (t) => t.id) : [e.task, ...state.tasks] });
    case 'task.removed': return set({ tasks: state.tasks.filter((t) => t.id !== e.id) });
    case 'task.event': return set({ ...(e.record.event.type === 'tool' && e.record.event.title && !/^(execute$|(mcp_+)?tufy_|(browser|chrome|computer|terminal|fs)_)/.test(e.record.event.title) ? { doing: { text: e.record.event.title, at: Date.now() } } : {}), events: { ...state.events, [e.record.taskId]: [...(state.events[e.record.taskId] ?? []), e.record] } });
    case 'handoff': return set({ handoffs: [e.handoff, ...state.handoffs] });
    case 'approval': return set({ approvals: [...state.approvals, e.approval] });
    case 'approval.resolved': return set({ approvals: state.approvals.filter((a) => a.id !== e.id) });
    case 'audit': return set({ audit: [e.entry, ...state.audit].slice(0, 300) });
    case 'tools.changed': clearTimeout(toolTimer); toolTimer = setTimeout(() => void refresh.tools().catch(() => {}), 60); return;
    case 'terminal': return set({ terminals: upsert(state.terminals, e.terminal, (t) => t.id) });
    case 'terminal.removed': return set({ terminals: state.terminals.filter((t) => t.id !== e.id) });
    case 'terminal.data': termData.forEach((f) => f(e)); return;
    case 'tool.execution': return e.execution.summary && e.execution.actor !== 'user' ? set({ doing: { text: e.execution.summary, at: Date.now() } }) : undefined;
    case 'setup': return set({ setup: e.status });
    case 'chrome': return set({ chrome: e.status });
    case 'browser.changed': return set({ browserVersion: state.browserVersion + 1 });
    case 'computer': return set({ computer: e.status });
    case 'system': return set({ health: e.health });
  }
}
let toolTimer: ReturnType<typeof setTimeout> | undefined;

function connect(port: number, token: string) {
  const s = new WebSocket(`ws://127.0.0.1:${port}`); ws?.close(); ws = s; s.onopen = () => s.send(JSON.stringify({ type: 'auth', token }));
  s.onmessage = async (m) => {
    const d: ServerMessage = JSON.parse(m.data);
    if (d.type === 'event') return apply(d.event);
    if (d.type === 'result') { pending.get(d.id)?.ok(d.result); pending.delete(d.id); return; } if (d.type === 'error') { pending.get(d.id)?.no(new Error(d.message)); pending.delete(d.id); return; }
    loaded.clear();
    const [health, settings, agents, tasks, approvals, tools, sources, providers, terminals, handoffs, audit] = await Promise.all([call('system.health'), call('settings.get'), call('agents.list'), call('tasks.list'), call('approvals.list'), call('tools.list'), call('sources.list'), call('providers.list'), call('terminals.list'), call('handoffs.list'), call('audit.list')]);
    set({ link: 'connected', linkError: undefined, health, settings, agents, tasks, approvals, tools, sources, providers, terminals, handoffs, audit, events: {} }); void refresh.adapters().catch(() => {}); void call('chrome.status').then((chrome) => set({ chrome })).catch(() => {}); void call('computer.status').then((computer) => set({ computer })).catch(() => {});
  };
  s.onclose = () => { if (ws !== s) return; for (const p of pending.values()) p.no(new Error('The connection to the core was lost')); pending.clear(); if (state.link === 'connected') set({ link: 'lost', approvals: [] }); setTimeout(() => { if (ws === s) void window.tufy.getCore().then(onCore); }, 1000); };
}
function onCore(c: any) { if (c.status === 'ready') connect(c.port, c.token); else if (c.status === 'failed') set({ link: 'failed', linkError: c.message }); else set({ link: state.link === 'connected' ? 'lost' : state.link }); }
export function start() { window.tufy.onCore(onCore); void window.tufy.getCore().then(onCore); }
