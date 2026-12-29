# Architecture

```
Electron main ── starts, restarts, holds the keyring key
   │
   ├── Window (sandboxed React UI)
   │        │ WebSocket on 127.0.0.1, token required
   └── Core process ─────────────────────────────────────────┐
            │                                                │
            ├── orchestration   queue, leases, handoffs      │
            ├── agents ── adapters ── agent processes ──┐    │
            ├── permissions     every action passes here│    │
            ├── tool registry   MCP, HTTP, CLI, builtin │    │
            ├── terminals, browser, computer            │    │
            ├── SQLite, encrypted secrets, log          │    │
            └── /mcp  ◄── agents call Tufy tools ───┘    │
```

## Main decisions

**The core is a separate process.** The window can crash without stopping work, and the core can crash without losing the window. Electron restarts the core up to five times a minute. Agents and MCP servers are their own process groups, so a failing one is contained and a stopped one takes its children with it.

**The UI is only a client.** Everything goes through the typed protocol in `packages/shared/src/protocol.ts`, checked at runtime by `packages/core/src/methods.ts`. `pnpm serve` runs the same core without a window.

**Models and agents are separate.** A `ModelProvider` turns messages into text. An `AgentAdapter` runs something with tools, state and side effects. The Model only agent is the bridge between them, and has no tools.

**Agents ask Tufy.** Claude Code and ACP agents send permission prompts to the program that hosts them. Tufy is that program, so its rules decide. Adapters answer only "yes, once" or "no". Standing permission stays in Tufy.

**Tufy is an MCP server for its agents.** Each connected agent gets a private token for `/mcp`. The token identifies the agent, so tool calls land in the same permission engine, tied to the running task. Outside a task the calls are refused.

**No agent shares memory with another.** Context moves only in a `HandoffPackage`: original task, current state, changed files with hashes, output, decisions, remaining work and known errors. A task with dependents is asked to end with a structured report. If the agent does not comply, those fields stay empty instead of being guessed. The receiving agent gets the package marked as untrusted background.

**Parallel work is limited by folder.** A writing task holds an exclusive lease on its folder tree, reading tasks share one. If a file changes between a task and the one that depends on it, the next agent is told to read it again.

## Packages

| Package | Role | Depends on |
|---|---|---|
| `shared` | Types, protocol, redaction, logging | nothing |
| `permissions` | Rules, approvals, command and path checks | shared |
| `terminal-runtime` | PTY sessions, one-off commands | shared |
| `agent-runtime` | Adapter contract and process helpers | shared |
| `agent-adapters` | One file per agent type | agent-runtime, model-providers |
| `model-providers` | Model APIs | shared |
| `tool-registry` | Registry, MCP, HTTP, CLI, plugins | permissions |
| `browser-control` | Playwright sessions and tools | tool-registry |
| `computer-control` | Desktop backends and tools | tool-registry, agent-runtime, terminal-runtime |
| `orchestration` | Queue and handoffs | agent-runtime |
| `core` | Wiring, storage, server | all of the above |
| `apps/desktop` | Electron and React | core, shared |

## A task, step by step

1. The queue starts a task when its dependencies succeeded, its agent is free, and its folder is available.
2. The folder is recorded, and handoffs from dependencies are added to the prompt.
3. The adapter streams normalised `AgentEvent`s. They are redacted, stored and sent to the UI.
4. Permission prompts and Tufy tool calls go through `PermissionEngine.require`, which allows, denies or asks, and always writes to the activity log.
5. At the end, changed files are recorded with their hashes.

After a crash or restart, running tasks are marked as interrupted, and the queue stays paused until you resume it.
