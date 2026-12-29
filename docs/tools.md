# Tools and plugins

Every tool has an id, description, input schema, output schema, required permission, risk level and time limit. A call is validated, then authorised, then run. The time limit starts after approval.

| Source | Added under Tools as | Notes |
|---|---|---|
| Local MCP server | Local MCP | Runs with your user account and a cleaned environment |
| Remote MCP server | Remote MCP | Streamable HTTP. OAuth sign-in is not supported, use a header |
| HTTP API | HTTP API | JSON list of requests. The host must be fixed |
| Command | Command | Arguments go straight to the program, never through a shell |

`{name}` placeholders are filled from the input. In commands, a value that fills a whole argument may not start with a dash.

Secrets: save one under Settings, then write `secret:name`, or `Bearer secret:name`, in an environment value or header.

MCP servers can describe their own tools as harmless. Tufy ignores that and asks until you add a rule.

## Plugins

A plugin is a folder with an `tufy-plugin.json` that describes one source of any type above. Plugins contain no code that runs inside Tufy, and stay off until you turn them on. `${pluginDir}` is replaced with the plugin folder, so a plugin can ship its own MCP server:

```json
{ "name": "My plugin", "source": { "type": "mcp-stdio", "command": "node", "args": ["${pluginDir}/server.mjs"] } }
```

Put it in `~/.local/share/tufy/plugins/<id>/`. The folder name becomes the id: lowercase letters, digits and dashes. A working example is in `examples/plugins`.
