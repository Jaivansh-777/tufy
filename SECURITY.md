# Security

Please report vulnerabilities privately through the repository's "Report a vulnerability" page, not in a public issue. Only the latest version receives fixes.

## The default is permissive

Out of the box, agents may use your files, apps, browser, mouse and keyboard without asking. You are still asked about commands recognised as destructive and about typing into terminal windows. Deny rules, blocked hosts, credential folders and the emergency stop always apply. The check for destructive commands can be fooled, and a web page can try to trick an agent. Switch to **Ask me first** under Settings, Permissions when you work with content or agents you do not trust.

## What Tufy protects

| Threat | Protection |
|---|---|
| An agent acts without consent | Requests are allowed, asked or denied by one engine. Unanswered requests are denied |
| An agent widens its own permissions | Only you can add rules. Agents get one-time answers and cannot drive Tufy's windows. A wildcard rule never covers a command recognised as destructive, and never covers commands with shell operators |
| A path trick escapes the workspace | Paths are resolved through symlinks first. Known credential folders are always blocked. With "Ask me first", writes outside the workspace are refused |
| Another website or user reaches the core | It listens on 127.0.0.1 only, needs a random token, and checks the Host header |
| A key leaks | Secrets are AES-256-GCM encrypted with a key sealed by the system keyring. Without a keyring nothing is saved. Known keys and common key formats are removed from logs, stored output and tool results |
| Agent output attacks the interface | It is shown as plain text in a sandboxed window with a strict content policy |
| One agent manipulates the next | Handoffs are marked as untrusted, and you can edit them. This lowers the risk of prompt injection but cannot remove it |
| Something goes wrong | **Stop everything**, or Ctrl+Shift+Period, cancels tasks, disconnects agents, ends agent browser sessions and denies all requests until released |

## What it does not protect

Tufy is not a sandbox. Agents and local MCP servers run as your user. See [limitations](docs/limitations.md). Task prompts and agent output are stored unencrypted in your data folder.

## Your Chrome and your microphone

- The Chrome extension gives agents your signed-in browser. In automatic mode they can click and type on any site you are signed in to. Buttons whose label reads like a payment, purchase, transfer or permanent deletion always ask first. That check reads labels, so it cannot recognise every risky button. Block sites under Permissions, or do not add the extension, if this is too much.
- The extension connects only to this computer. Tufy accepts only the extension's origin plus a secret, and the extension checks a second secret before obeying. Both are in the extension folder, which only your user account should be able to read. Password fields are never read or filled.
- Text on web pages is untrusted and can try to mislead a model. Watch agents that work in signed-in tabs.
- The microphone is on only after you click the orb, and turns itself off after 90 quiet seconds. Audio is turned into text on your computer and is not stored. The resulting text goes to the agent, and so to its model provider.
- Approvals must be clicked. They cannot be given by voice.
