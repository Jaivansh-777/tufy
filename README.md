# Tufy

A voice assistant that uses your computer, powered by the AI agent you already have, or by a free one it sets up for you.

[![CI](https://github.com/Jaivansh-777/tufy/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Jaivansh-777/tufy/actions/workflows/ci.yml)

[![Tufy opens a page in Chrome, clicks a link and answers aloud. Click to watch](docs/media/demo.jpg)](docs/media/demo.mp4)

The demo is a real run with some waiting cut out. The voice that asks is synthetic.

Tufy is a desktop app that connects the AI agents you already use, and puts one set of permissions, one task queue and one activity log in front of them. It is not another chatbot or coding agent.

- **Connect agents** you already have, with their existing sign-in: Claude Code, OpenCode, Codex CLI, Gemini CLI, any agent that speaks the Agent Client Protocol (ACP), or any command.
- **Watch and stop** agents. A small window stays on top while they work and shows the current action. Agents ask before anything that is not low risk. Under Settings, Permissions you can choose **Allow everything**, and then only destructive commands and typing into terminals still ask.
- **Orchestrate** several agents: dependencies, retries, one writer per folder, and explicit handoff packages between agents.
- **Talk to it**: a small always-on-top orb. Click it and speak, or type. It answers aloud, can be interrupted, and takes new instructions while it works. Speech runs on your computer (Linux only for now, set up from the Overview page, about 1.2 GB).
- **Work in your own Chrome**: an extension lets agents read, click and type in your tabs, with an orange frame while they do. The Browser page shows how to add it. Without it, agents use their own Chrome window, which has the same pointer and keeps its sign-ins.
- **Share tools**: MCP servers, HTTP APIs, commands, a browser, terminals and your desktop, offered to agents under the same rules.

Status: 0.1, developed on Linux. Windows is an early preview. See [what has been tested](#what-has-been-tested) and [limitations](docs/limitations.md).

## How it fits together

![Blueprint of Tufy: window, voice, agents, permissions, tools and core, down to Chrome and the desktop](docs/media/blueprint.png)

The details are in [docs/architecture.md](docs/architecture.md).

## Install

Download from [Releases](https://github.com/Jaivansh-777/tufy/releases). No terminal, account or subscription is needed to try it.

| System | File | Notes |
|---|---|---|
| Ubuntu, Debian | `.deb` | `sudo apt install ./Tufy-0.1.0-linux-amd64.deb` |
| Other Linux | `.AppImage` | Make it executable, then open it |
| Windows, early preview | `.exe` | Chat, browser, terminals and files. No voice or desktop control yet. The file is not signed, so Windows warns before it opens. Compare it with `SHA256SUMS` |

On first start, choose which AI to use:

- **Start free.** Tufy downloads OpenCode and uses one of its free models. What you ask, and the pages it reads, go to OpenCode's servers. Which models are free can change.
- **Use an agent I have.** Tufy finds the ones installed on your computer and uses their existing sign-in.
- **Use my API key.** Anthropic, OpenAI, Google Gemini or OpenRouter, through OpenCode. The key is stored encrypted on your computer.

### From source

You need Node.js 22.13 or later, [pnpm](https://pnpm.io), and on Linux a C++ compiler with `make` and Python 3 (to build `node-pty`).

```sh
git clone https://github.com/Jaivansh-777/tufy && cd tufy
pnpm install
pnpm exec playwright install chromium   # optional, otherwise an installed Chrome is used
pnpm build
pnpm start
```

`pnpm dev` starts the app with live reload, and `pnpm package` builds the installers for your system.

Computer control has extra requirements, listed in [docs/computer-control.md](docs/computer-control.md).

## First steps

1. **Agents**, add an agent. Installed ones show their version. Choose a workspace folder.
2. Send a task, for example "open chrome and search for developer jobs". The floating window shows what the agent is doing.
3. **Orchestration** shows every task. Open a finished one and choose **Hand off** to pass it to another agent.

## Agents

| Agent | How it connects | Who approves actions |
|---|---|---|
| Claude Code | `claude -p` streaming JSON | Tufy. Claude Code may run commands it rates read-only without asking |
| OpenCode | ACP | Tufy. The preset switches OpenCode to ask mode |
| Gemini CLI | ACP | Tufy, for the actions Gemini CLI asks about |
| Antigravity CLI | ACP | Partly. It edits workspace files without asking and obeys its own saved allow list |
| Codex CLI | `codex exec --json` | Nobody. The Codex sandbox limits it to the workspace |
| Custom ACP agent | ACP | Tufy, for the actions the agent asks about |
| Generic CLI | One process per task | Nobody. The command has your full user permissions |
| Model only | A model provider | Not needed. It has no tools |

When files change during a task and Tufy was never asked, the task says so.

## What has been tested

| Area | Tested how |
|---|---|
| Claude Code 2.1, OpenCode 2.3, Antigravity CLI 1.6 | Real agents: file edits, approvals, Tufy tools, interrupt, and a Claude Code to OpenCode handoff |
| Codex CLI, Gemini CLI | **Not run with a real account.** Flags and event names were checked against Codex 0.180 and Gemini CLI 0.74; behaviour is tested with fakes |
| Ollama | Real local model |
| OpenAI, Anthropic, Google, OpenAI-compatible, custom HTTP | Local fake servers only, no real API calls |
| MCP over stdio, HTTP tools, command tools, plugins | Real processes and servers |
| MCP over remote HTTP | Tufy's own endpoint with real agents. The client side is not covered by a test |
| Browser | Real Chromium |
| Desktop app | Real Electron, including a restart and a killed core process |
| Installers | GitHub installs the `.deb` on Ubuntu 24.04 and the `.exe` on Windows, then goes through **Start free**, asks a question and opens a terminal. The AppImage was tested by hand on Arch-based Linux only |
| Windows | Only the installer check above. The Chrome extension and other agents were not tried there |
| **Use my API key** | A fake agent only, no real key |
| Computer control | See [docs/computer-control.md](docs/computer-control.md) |

## Commands

| Command | What it does |
|---|---|
| `pnpm test` | Unit and integration tests. No accounts needed |
| `pnpm test:e2e` | Builds and drives the desktop app |
| `pnpm test:live` | Runs your installed agents. Uses a little of your quota |
| `pnpm typecheck` | Type checking |
| `pnpm package` | Builds the installers for your system |
| `pnpm serve` | Runs the core without a window |

## Documentation

[Architecture](docs/architecture.md) · [Writing an adapter](docs/adapters.md) · [Tools and plugins](docs/tools.md) · [Configuration](docs/configuration.md) · [Computer control](docs/computer-control.md) · [Limitations](docs/limitations.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

## License

[MIT](LICENSE). Voice setup downloads two speech models that have their own licences: [Parakeet TDT 0.6B v2](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v2) by NVIDIA (CC BY 4.0, converted to ONNX by [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)) and [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0).
