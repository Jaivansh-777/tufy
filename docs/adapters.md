# Writing an adapter

First check whether you need one. If the agent speaks [ACP](https://agentclientprotocol.com), add it as a **Custom ACP agent**. If it is a one-shot command, use **Generic CLI agent**.

An adapter implements `AgentAdapter` from `packages/agent-runtime`. Extend `BaseAdapter`, which provides state, the output buffer, cancellation and events:

```ts
export class MyAdapter extends BaseAdapter {
  getCapabilities() { return capabilities({ streaming: true, interrupt: true }, { permissionPrompts: 'This agent cannot ask' }); }
  getHealth() { return cliHealth('my-agent', this.connected); }
  protected async doConnect() { /* start and complete a real handshake, or throw */ }
  protected async doDisconnect() { /* stop every process you started */ }
  protected async doInterrupt() { /* must work, even if the agent ignores you */ }
  protected async runTask(task: AgentTask) { this.emit({ type: 'text', text: '...' }); return 'completed' as const; }
}
```

Export an `AdapterFactory`, add it to the list in `packages/core/src/core.ts`, and it appears in the app.

| Contract method | Provided by |
|---|---|
| `connect`, `disconnect`, `sendTask`, `interrupt`, `getStatus`, `getOutput` | `BaseAdapter`, calling your `do...` methods |
| `getCapabilities`, `getHealth` | You |

## Rules

- **Report capabilities truthfully.** Anything you leave out is shown as unsupported, with your reason. If the agent acts without asking, say so in `permissionPrompts`.
- **Ask before acting.** Pass every permission prompt to `host.authorize`. `false` means no. If anything goes wrong, answer no.
- **Never forward a permanent approval** to the agent. Answer once, every time.
- **Do not trust agent output.** Parse defensively and cap sizes.
- **Pass on only the credentials your agent needs**, with `agentEnv(config, host, ['MY_API_KEY'])`. Keep secrets off command lines.
- **Throw `AgentError`.** Set `transient` only when a retry could help.

Test with a fake that speaks the real wire format, as in `tests/fixtures`, and add the real agent to `tests/live`.
