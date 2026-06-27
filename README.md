# agents-hub

Orchestrate AI coding-agent CLIs (`claude`, `gemini`, `cursor-agent`) across your
local git repositories — using your **existing CLI logins, no API keys**. A NestJS
daemon drives the agents headless in isolated git worktrees; an Angular dashboard
launches and live-monitors runs, shows diffs, and gates merges.

Local-first by design: the daemon binds to loopback (`127.0.0.1`) only, and the
database is an embedded SQLite file — no server, no Docker required.

**Requirements:** Node 22+, pnpm 10+, git, and at least one of `claude` /
`gemini` / `cursor-agent` already logged in locally.

## Two commands

```bash
pnpm setup     # one-time: install deps, create .env, migrate, seed + detect CLIs + register repos
pnpm start     # run the daemon + dashboard → open http://127.0.0.1:4207
```

`pnpm setup` is idempotent and does everything to onboard. `pnpm start` serves the
API on `http://127.0.0.1:3007/api` and the dashboard on `http://127.0.0.1:4207`;
stop with `Ctrl-C` (the database is just a file under `.data/` — nothing else to
stop).

## More

- **Workflow & conventions:** [AGENTS.md](AGENTS.md) (plus [CLAUDE.md](CLAUDE.md) for Nx tooling)
- **Server / tunnel deployment**, the `LOCAL_ACCESS_TOKEN` gate, single-origin serving: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)
- **Autostart as a service:** [docs/AUTOSTART.md](docs/AUTOSTART.md)
- **Layout:** thin apps in `apps/{api,web,cli}`, real logic in `libs/server-*` and `libs/web-*`.
