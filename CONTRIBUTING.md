# Contributing

```sh
pnpm install
pnpm typecheck && pnpm test
pnpm test:e2e      # for changes to the app
pnpm test:live     # for changes to adapters, uses your own agents
```

- Keep packages independent. The allowed dependencies are listed in [docs/architecture.md](docs/architecture.md).
- Fix a bug together with a test that fails without the fix.
- Do not present something as working when it is not. Report it as unsupported, with the reason.
- Anything that acts on the user's behalf must go through `PermissionEngine.require`.
- Ask before adding a dependency.
- Update the documentation, including the "tested" tables, when behaviour changes.

New agents: see [docs/adapters.md](docs/adapters.md). By contributing you agree that your work is released under the MIT license.
