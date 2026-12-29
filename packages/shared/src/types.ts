/** Domain types shared by the core process and every client. */

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
export type JsonObject = Record<string, unknown>;

// ---------------------------------------------------------------- agents

export const AGENT_CAPABILITIES = [
  'streaming', 'interrupt', 'permissionPrompts', 'sessionContinuity', 'modelSelection', 'hostTools', 'usageReporting', 'codeExecution',
] as const;
export type AgentCapability = (typeof AGENT_CAPABILITIES)[number];
export interface CapabilityReport { supported: boolean; detail?: string }
export type AgentCapabilities = Record<AgentCapability, CapabilityReport>;

export type AgentState = 'disconnected' | 'connecting' | 'idle' | 'busy' | 'error';
export interface AgentHealth { ok: boolean; checkedAt: number; detail: string; version?: string }

export interface AgentConfig {
  id: string;
  name: string;
  /** Adapter kind, for example `claude-code`, `acp`, `codex`, `cli`, `model`. */
  kind: string;
  cwd: string;
  command?: string;
  args?: string[];
  /** Plain environment values. Values of the form `secret:<name>` are resolved from the secret store at launch. */
  env?: Record<string, string>;
  model?: string;
  /** Adapter-specific options, validated by the adapter. */
  options?: JsonObject;
  /** Offer Tufy's own tools to this agent over MCP. */
  exposeTools?: boolean;
}

export interface AgentSnapshot {
  config: AgentConfig;
  state: AgentState;
  capabilities: AgentCapabilities;
  health?: AgentHealth;
  error?: string;
  currentTaskId?: string;
  models?: { id: string; name: string }[];
  currentModel?: string;
}

export interface AdapterInfo {
  kind: string;
  preset: string;
  label: string;
  description: string;
  defaults: Partial<AgentConfig>;
  installed: boolean;
  version?: string;
  path?: string;
  note?: string;
}

/** Normalised output of any agent. All text in here is untrusted. */
export type AgentEvent =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string }
  | { type: 'tool'; callId: string; title: string; kind?: string; status: 'pending' | 'running' | 'done' | 'failed'; input?: string; output?: string }
  | { type: 'usage'; inputTokens?: number; outputTokens?: number; costUsd?: number }
  | { type: 'notice'; level: 'info' | 'warn' | 'error'; text: string };

// ---------------------------------------------------------------- tasks

export type TaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
export const TERMINAL_TASK_STATES: readonly TaskStatus[] = ['succeeded', 'failed', 'cancelled', 'interrupted'];

export interface Task {
  id: string;
  title: string;
  prompt: string;
  agentId: string;
  cwd: string;
  /** `write` takes an exclusive lease on the workspace, `read` a shared one. */
  access: 'read' | 'write';
  dependsOn: string[];
  status: TaskStatus;
  /** Why a queued task is not running yet. */
  waitingOn?: string;
  attempt: number;
  maxRetries: number;
  timeoutMs: number;
  handoffId?: string;
  /** Sent from the floating assistant: answered in a few spoken words. */
  chat?: boolean;
  /** What the agent was doing when this message interrupted it. */
  steers?: string;
  result?: string;
  error?: string;
  filesChanged?: FileRef[];
  conflicts?: string[];
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
}

export interface SetupItem { state: 'missing' | 'working' | 'ready' | 'error' | 'unsupported'; progress?: number; detail?: string }
/** Parts a new user may still need to download. */
export interface SetupStatus { opencode: SetupItem; voice: SetupItem; downloadMb: { opencode: number; voice: number } }
export interface VoiceStatus { state: 'missing' | 'off' | 'loading' | 'ready' | 'error'; detail?: string }
export interface ChromeStatus { connected: boolean; /** Where the unpacked extension is. */ folder: string; problem?: string }
export interface FileRef { path: string; sha256?: string; change: 'added' | 'modified' | 'deleted' | 'referenced' }
export interface TaskEventRecord { seq: number; taskId: string; at: number; event: AgentEvent }

export interface HandoffPackage {
  id: string;
  fromTaskId: string;
  fromAgent: string;
  toAgentId?: string;
  createdAt: number;
  originalTask: string;
  currentState: string;
  relevantFiles: FileRef[];
  agentOutput: string;
  decisions: string[];
  remainingWork: string[];
  knownErrors: string[];
  /** Whether decisions/remaining/errors were reported by the agent or are missing. */
  reported: boolean;
}

// ---------------------------------------------------------------- permissions

export type Actor = { type: 'user' } | { type: 'agent'; id: string; name: string } | { type: 'system'; name: string };
export type Risk = 'low' | 'medium' | 'high' | 'critical';
export type Effect = 'allow' | 'ask' | 'deny';

export interface PermissionRequest {
  actor: Actor;
  /** Dotted capability such as `terminal.exec` or `browser.navigate`. */
  capability: string;
  /** What it acts on: a command, a path, a URL, a tool id. */
  resource: string;
  summary: string;
  detail?: string;
  risk: Risk;
  taskId?: string;
}

export interface PermissionRule {
  id: string;
  effect: Effect;
  /** Agent id, `user`, or `*` for any agent. */
  actor: string;
  capability: string;
  resource: string;
  scope: 'session' | 'persistent';
  createdAt: number;
  note?: string;
}

export interface Approval { id: string; request: PermissionRequest; createdAt: number; expiresAt: number; reasons: string[] }
export type ApprovalAnswer = 'allow-once' | 'allow-session' | 'allow-always' | 'deny';

export interface AuditEntry {
  seq: number; at: number; actor: string; capability: string; resource: string;
  decision: 'allowed' | 'denied' | 'info'; reason: string; taskId?: string;
}

// ---------------------------------------------------------------- tools

export interface ToolDescriptor {
  id: string;
  name: string;
  description: string;
  source: string;
  inputSchema: JsonObject;
  outputSchema: JsonObject;
  permission: { capability: string; risk: Risk };
  timeoutMs: number;
  enabled: boolean;
}
export interface ToolExecution {
  id: string; toolId: string; actor: string; status: 'awaiting-permission' | 'running' | 'succeeded' | 'failed' | 'denied' | 'timed-out';
  startedAt: number; endedAt?: number; error?: string; /** What this call does, in words. */ summary?: string;
}
export type ToolContent = { type: 'text'; text: string } | { type: 'image'; mimeType: string; data: string };
export interface ToolResult { content: ToolContent[]; isError?: boolean; structured?: unknown }

export type ToolSourceConfig =
  | { type: 'mcp-stdio'; id: string; name: string; enabled: boolean; command: string; args: string[]; env?: Record<string, string>; cwd?: string }
  | { type: 'mcp-http'; id: string; name: string; enabled: boolean; url: string; headers?: Record<string, string> }
  | { type: 'http'; id: string; name: string; enabled: boolean; tools: HttpToolSpec[] }
  | { type: 'cli'; id: string; name: string; enabled: boolean; tools: CliToolSpec[] };

export interface HttpToolSpec {
  name: string; description: string; method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** `{param}` placeholders are URL-encoded. They are not allowed in the host. */
  url: string; headers?: Record<string, string>; inputSchema: JsonObject; timeoutMs?: number;
}
export interface CliToolSpec {
  name: string; description: string; command: string;
  /** `{param}` placeholders become single argv entries. No shell is involved. */
  args: string[]; inputSchema: JsonObject; timeoutMs?: number; risk?: Risk;
}
export interface ToolSourceStatus {
  config: ToolSourceConfig; origin: 'user' | 'plugin'; state: 'disabled' | 'connecting' | 'connected' | 'error'; error?: string; toolCount: number; server?: string;
}

// ---------------------------------------------------------------- models

export type ProviderKind = 'openai' | 'anthropic' | 'google' | 'openai-compatible' | 'ollama' | 'custom-http';
export interface ProviderConfig {
  id: string; kind: ProviderKind; name: string; baseUrl?: string;
  /** Name of the secret holding the API key. */
  secret?: string;
  /** Environment variable to read when no secret is stored. */
  envVar?: string;
  defaultModel?: string;
  options?: JsonObject;
}
export interface ProviderStatus { config: ProviderConfig; hasCredential: boolean; credentialSource?: 'secret' | 'env' }

// ---------------------------------------------------------------- terminals, browser, computer

export interface TerminalInfo {
  id: string; title: string; command: string; args: string[]; cwd: string; pid?: number; status: 'running' | 'exited' | 'restored';
  exitCode?: number; signal?: number; owner: string; createdAt: number; cols: number; rows: number;
}
export interface BrowserTab { id: string; url: string; title: string; active: boolean }
export interface BrowserSessionInfo { id: string; name: string; headless: boolean; owner: string; tabs: BrowserTab[]; downloads: { name: string; path: string }[] }

export interface WindowInfo { id: string; title: string; app: string; active: boolean; pid?: number; x: number; y: number; width: number; height: number }
export interface AccessibleNode { ref: string; role: string; name: string; x: number; y: number; width: number; height: number; actions: string[]; depth: number }
export type ComputerFeature = 'screenshot' | 'mouse' | 'keyboard' | 'windows' | 'accessibility' | 'recording';
export interface ComputerStatus {
  platform: string; backend: string; features: Record<ComputerFeature, CapabilityReport>;
  /** Who may drive input right now. */
  control: 'agents' | 'human' | 'paused';
  recording: boolean;
}

export interface SystemHealth {
  uptimeMs: number; memoryMb: number; version: string; secretStorage: 'keyring' | 'env-key' | 'unavailable'; stopped: boolean; queuePaused: boolean; dataDir: string;
}
export interface Settings {
  /** `auto` lets agents act without asking, except for destructive commands and typing into terminals. `ask` asks before anything that is not low risk. */
  approvals: 'auto' | 'ask';
  /** The agent the floating assistant talks to. The first connected one when unset. */
  chatAgent?: string;
  approvalTimeoutSec: number;
  /** Extra directories agents may touch in addition to their workspace. */
  allowedPaths: string[];
  networkMode: 'ask' | 'allowlist' | 'open';
  allowedHosts: string[];
  blockedHosts: string[];
  maxParallelTasks: number;
}
export const DEFAULT_SETTINGS: Settings = {
  approvals: 'ask', approvalTimeoutSec: 300, allowedPaths: [], networkMode: 'ask', allowedHosts: [], blockedHosts: [], maxParallelTasks: 4,
};
