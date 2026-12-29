# Configuration

Settings live in the app. Data is kept in `~/.local/share/tufy` (or `$XDG_DATA_HOME/tufy`).

## Environment variables

| Variable | Purpose |
|---|---|
| `TUFY_DATA_DIR` | Use another data folder |
| `TUFY_MASTER_KEY` | 64 hexadecimal characters. Encrypts secrets when there is no system keyring, for example with `pnpm serve`. Create one with `openssl rand -hex 32` |
| `TUFY_PORT` | Fixed port for `pnpm serve`. Random by default |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` | Used by model providers without a saved key, and passed to the matching agents |
| `TUFY_HEADLESS_BROWSER` | Set to `1` to run agent browsers without a window |
| `TUFY_LIVE_OPENCODE_MODEL` | Model for the OpenCode live tests |

Agents and MCP servers do not inherit variables that look like credentials. The exceptions are the ones their adapter names and the ones you set on the agent. Your own terminals inherit everything.

## Headless

`pnpm serve` writes the port and token to `server.json` in the data folder, readable only by you. Connect to `ws://127.0.0.1:<port>` and send:

```json
{ "type": "auth", "token": "..." }
{ "type": "call", "id": 1, "method": "agents.list", "params": {} }
```

Only one core can use a data folder at a time.

## Example agents

| Agent | Command | Arguments |
|---|---|---|
| Any ACP agent | `my-agent` | `acp` |
| A script | `/home/me/bin/ask` | `--question`, `{prompt}` |

## Voice and the floating assistant

**Set up voice** on the Overview page, or `pnpm voice:setup`, installs speech recognition (Parakeet) and a voice (Kokoro) into `<data folder>/voice`. They load when you first talk and unload after two idle minutes, which frees over 1 GB.

The orb talks to the first connected agent, or to the one in the `chatAgent` setting. Closing the main window leaves the assistant running; right-click it to open the window again or to quit. Running the app again with `--talk` toggles the microphone, so you can bind it to a system shortcut.
