# Limitations

**Tufy is not a sandbox.** It controls what goes through it. An agent is a program running as you. Built-in tools that the agent never asks about are outside Tufy's reach, and a malicious agent could ignore it entirely. Use a container or a separate user account for agents you do not trust.

- **What agents ask is up to them.** Claude Code runs some read-only commands without asking. Antigravity CLI edits workspace files without asking. Codex CLI and generic commands never ask. The app shows this for each agent.
- **Project settings can matter.** Claude Code runs without your personal and project settings, so `CLAUDE.md` and your own allow lists are not used. OpenCode still reads the project's `opencode.json`, which can define more permissive agents.
- **Command warnings are a hint.** The check for destructive commands matches patterns and can be fooled. Read the command.
- **Network rules cover** the browser, HTTP tools, model providers, and web requests that agents ask about. They do not filter an agent's own traffic. With "Allow everything", unknown hosts are allowed unless you choose "Only listed hosts". In "ask" mode a page may load resources from other sites; in "only listed hosts" mode it may not.
- **Your own Chrome** needs the extension from the Browser page before agents can read or fill in its pages. Without it they use a separate Chrome window with its own profile.
- **The floating window** stays on top on KDE Plasma and X11. Other Wayland desktops may place it like a normal window.
- **File tracking** compares size and modification time, skips folders such as `node_modules`, and gives up above 20,000 files.
- **Terminals** merge normal and error output, as every PTY does. Closed sessions come back as text, not as running programs.
- **Remote computers** are not supported. You can run `ssh` in a terminal.
- **Windows and macOS** are untested, and computer control reports itself as unavailable there.
- **Packaged installers** do not exist yet.
- **Voice** understands English only, and needs `pnpm voice:setup` on Linux. Without headphones, loud speakers can make the assistant interrupt itself.
- **The Chrome extension** must be added by hand once. It cannot work on `chrome://` pages, the Chrome Web Store or inside embedded frames from other sites. Some sites show a captcha, which agents leave to you.
- **Changing course mid-task** cancels the current turn and continues in the same session. A tool call already under way may still finish.
