import type * as T from './types.ts';

/** Every RPC method: parameters and result. The server validates parameters at runtime. */
export interface Api {
  'system.health': { params: {}; result: T.SystemHealth };
  'system.stop': { params: {}; result: void };
  'system.release': { params: {}; result: void };
  'settings.get': { params: {}; result: T.Settings };
  'settings.set': { params: Partial<T.Settings>; result: T.Settings };

  'agents.adapters': { params: {}; result: T.AdapterInfo[] };
  'agents.list': { params: {}; result: T.AgentSnapshot[] };
  'agents.save': { params: Omit<T.AgentConfig, 'id'> & { id?: string }; result: T.AgentSnapshot };
  'agents.remove': { params: { id: string }; result: void };
  'agents.connect': { params: { id: string }; result: T.AgentSnapshot };
  'agents.disconnect': { params: { id: string }; result: T.AgentSnapshot };
  'agents.interrupt': { params: { id: string }; result: void };
  'agents.health': { params: { id: string }; result: T.AgentHealth };

  'tasks.list': { params: {}; result: T.Task[] };
  'tasks.create': { params: Pick<T.Task, 'prompt' | 'agentId'> & Partial<Pick<T.Task, 'title' | 'cwd' | 'access' | 'dependsOn' | 'maxRetries' | 'timeoutMs' | 'handoffId'>>; result: T.Task };
  /** Talks to an agent. If it is working, the message redirects it. */
  'chat.send': { params: { text: string; agentId?: string }; result: T.Task };
  /** Wakes a resting agent before the message is ready. */
  'chat.prepare': { params: {}; result: void };
  'setup.status': { params: {}; result: T.SetupStatus };
  'setup.install': { params: { what: 'opencode' | 'voice' }; result: void };
  /** Adds a first agent with sensible settings, connects it and makes it the assistant. */
  'setup.connect': { params: { preset: string; provider?: 'anthropic' | 'openai' | 'google' | 'openrouter'; key?: string }; result: T.AgentSnapshot };
  'voice.status': { params: {}; result: T.VoiceStatus };
  'voice.start': { params: {}; result: void };
  'voice.transcribe': { params: { pcm: string }; result: string };
  'voice.speak': { params: { text: string }; result: { pcm: string; rate: number } };
  'voice.hush': { params: {}; result: void };
  'chrome.status': { params: {}; result: T.ChromeStatus };
  'tasks.cancel': { params: { id: string }; result: T.Task };
  'tasks.retry': { params: { id: string }; result: T.Task };
  'tasks.remove': { params: { id: string }; result: void };
  'tasks.events': { params: { taskId?: string; agentId?: string; limit?: number }; result: T.TaskEventRecord[] };
  'queue.pause': { params: { paused: boolean }; result: void };
  'handoffs.list': { params: {}; result: T.HandoffPackage[] };
  'handoffs.preview': { params: { taskId: string }; result: T.HandoffPackage };
  'handoffs.send': { params: { handoff: T.HandoffPackage; agentId: string; instructions: string; access?: 'read' | 'write' }; result: T.Task };

  'approvals.list': { params: {}; result: T.Approval[] };
  'approvals.answer': { params: { id: string; answer: T.ApprovalAnswer }; result: void };
  'rules.list': { params: {}; result: T.PermissionRule[] };
  'rules.add': { params: Omit<T.PermissionRule, 'id' | 'createdAt'>; result: T.PermissionRule };
  'rules.remove': { params: { id: string }; result: void };
  'audit.list': { params: { limit?: number }; result: T.AuditEntry[] };

  'tools.list': { params: {}; result: T.ToolDescriptor[] };
  'tools.executions': { params: {}; result: T.ToolExecution[] };
  'tools.setEnabled': { params: { id: string; enabled: boolean }; result: void };
  'tools.call': { params: { id: string; input: T.JsonObject }; result: T.ToolResult };
  'sources.list': { params: {}; result: T.ToolSourceStatus[] };
  'sources.save': { params: { config: T.ToolSourceConfig }; result: T.ToolSourceStatus };
  'sources.remove': { params: { id: string }; result: void };
  'sources.reconnect': { params: { id: string }; result: T.ToolSourceStatus };

  'providers.list': { params: {}; result: T.ProviderStatus[] };
  'providers.save': { params: { config: T.ProviderConfig; apiKey?: string }; result: T.ProviderStatus };
  'providers.remove': { params: { id: string }; result: void };
  'providers.models': { params: { id: string }; result: string[] };
  'providers.test': { params: { id: string; model?: string }; result: { text: string; ms: number } };
  'secrets.list': { params: {}; result: string[] };
  'secrets.set': { params: { name: string; value: string }; result: void };
  'secrets.remove': { params: { name: string }; result: void };

  'terminals.list': { params: {}; result: T.TerminalInfo[] };
  'terminals.create': { params: { command?: string; args?: string[]; cwd?: string; title?: string; cols?: number; rows?: number }; result: T.TerminalInfo };
  'terminals.snapshot': { params: { id: string }; result: { data: string; offset: number } };
  'terminals.write': { params: { id: string; data: string }; result: void };
  'terminals.resize': { params: { id: string; cols: number; rows: number }; result: void };
  'terminals.interrupt': { params: { id: string }; result: void };
  'terminals.close': { params: { id: string }; result: void };

  'browser.sessions': { params: {}; result: T.BrowserSessionInfo[] };
  'browser.open': { params: { name?: string; headless?: boolean }; result: T.BrowserSessionInfo };
  'browser.close': { params: { id: string }; result: void };
  'browser.navigate': { params: { sessionId: string; url: string; newTab?: boolean }; result: T.BrowserSessionInfo };
  'browser.screenshot': { params: { sessionId: string }; result: { mimeType: string; data: string } };

  'computer.status': { params: {}; result: T.ComputerStatus };
  'computer.control': { params: { control: T.ComputerStatus['control'] }; result: T.ComputerStatus };
  'computer.screenshot': { params: {}; result: { mimeType: string; data: string } };
  'computer.windows': { params: {}; result: T.WindowInfo[] };
  'computer.record': { params: { on: boolean }; result: { path?: string } };
}
export type Method = keyof Api;

export type CoreEvent =
  | { type: 'agent'; agent: T.AgentSnapshot }
  | { type: 'agent.removed'; id: string }
  | { type: 'task'; task: T.Task }
  | { type: 'task.removed'; id: string }
  | { type: 'task.event'; record: T.TaskEventRecord; agentId: string }
  | { type: 'handoff'; handoff: T.HandoffPackage }
  | { type: 'approval'; approval: T.Approval }
  | { type: 'approval.resolved'; id: string }
  | { type: 'audit'; entry: T.AuditEntry }
  | { type: 'tools.changed' }
  | { type: 'tool.execution'; execution: T.ToolExecution }
  | { type: 'terminal'; terminal: T.TerminalInfo }
  | { type: 'terminal.removed'; id: string }
  | { type: 'terminal.data'; id: string; data: string; offset: number }
  | { type: 'browser.changed' }
  | { type: 'setup'; status: T.SetupStatus }
  | { type: 'voice'; status: T.VoiceStatus }
  | { type: 'chrome'; status: T.ChromeStatus }
  | { type: 'computer'; status: T.ComputerStatus }
  | { type: 'system'; health: T.SystemHealth };

export type ClientMessage = { type: 'auth'; token: string } | { type: 'call'; id: number; method: Method; params: unknown };
export type ServerMessage =
  | { type: 'ready' }
  | { type: 'result'; id: number; result: unknown }
  | { type: 'error'; id: number; message: string; code: string }
  | { type: 'event'; event: CoreEvent };
