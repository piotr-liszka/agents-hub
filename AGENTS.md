# AGENTS.md — agents-hub

Master instructions for AI coding agents working in this repo. Applies to all agents
(Claude Code, Cursor, Gemini, etc.). Nx-specific tooling guidance lives in `CLAUDE.md`
(auto-managed by Nx); this file is the source of truth for **how we work**.

## What this is

An Nx monorepo that orchestrates AI coding-agent CLIs across local git repos.

- `apps/api` — NestJS daemon (orchestration brain)
- `apps/web` — Angular dashboard
- `apps/cli` — nest-commander (setup/seed/ops)
- `libs/*` — shared DTOs, auth, database (TypeORM), runtime, worktrees

Stack: **Nx · Angular 21 · NestJS 11 · TypeORM + SQLite · pnpm · TypeScript**.

## The workflow — always follow this flow

```
plan → approve → implement & write tests → self review → approve → PR
```

1. **Plan.** Before writing code, produce a short plan: what changes, which projects
   (`apps/*` / `libs/*`), data/migration impact, and how it will be tested. Use the
   `nx-workspace` skill to ground the plan in the real project graph.
2. **Approve (human).** Wait for the user to approve the plan. Do not start implementing
   until approved.
3. **Implement & write tests.** Build the change **and its tests together** — a change is
   not "done" without tests. Follow the best-practice skills for the area you touch
   (see Skill map). Prefer `nx generate` (via the `nx-generate` skill) for scaffolding.
4. **Self review.** Invoke the **`self-review`** skill on your own diff. It runs
   lint/test/typecheck/build/format, checks the change against project conventions and the
   best-practice skills, confirms tests actually cover the change, and flags workarounds.
   Fix everything until the verdict is **READY**. Do not skip this step.
5. **Approve (human).** Present the self-review verdict and wait for approval.
6. **PR.** Only after approval, open the PR.

Never collapse steps: no implementing before plan approval, no PR before a clean
self-review **and** human approval.

## Skill map

| Step / area                                           | Use skill                  |
| ----------------------------------------------------- | -------------------------- |
| Explore graph, projects, targets, deps                | `nx-workspace` (Nx plugin) |
| Scaffold apps/libs/components/etc.                    | `nx-generate` (Nx plugin)  |
| Run/debug tasks                                       | `nx-run-tasks` (Nx plugin) |
| Angular code (`apps/web`)                             | `angular-developer`        |
| NestJS code (`apps/api`, `apps/cli`, `libs/server-*`) | `nestjs-best-practices`    |
| Entities / migrations / queries                       | `typeorm`                  |
| Unit tests                                            | `vitest` + `testing`       |
| Web end-to-end tests                                  | `webapp-testing`           |
| Before requesting PR approval                         | **`self-review`**          |
| Find/install more skills                              | `find-skills`              |

The Nx plugin also provides `monitor-ci`, `nx-import`, `nx-plugins`,
`link-workspace-packages`, the `ci-monitor-subagent`, and the Nx MCP server.

## Core conventions

- **Run everything through Nx.** Prefer `pnpm nx affected -t <targets>` (or `run-many`);
  don't call underlying tooling directly. Prefix with `pnpm`.
- **Thin apps, fat libs.** Real logic lives in `libs/`; `apps/` are thin shells that wire
  and deploy. New feature/domain code goes in (or gets factored into) a lib.
- **Respect module boundaries.** Import across projects via `@agents-hub/*` aliases, never
  deep relative paths. Don't introduce boundary violations or cycles.
- **Schema changes ship a migration** (`pnpm db:migrate:generate …`). No `synchronize` in
  non-dev. See the `typeorm` skill.
- **Tests are mandatory**, written with the change. New behavior → test; bug fix →
  regression test. Healthy tests only (no `.skip`/`.only`, real assertions, deterministic).
- **No workarounds.** No `any` to dodge types, no unexplained `eslint-disable`, no `--force`,
  no skipped checks, no "temporary" hacks. If a real constraint forces a compromise, surface
  it explicitly instead of hiding it.
- **No secrets in the repo.** Use `.env` (gitignored) and `@nestjs/config`.

## Review recordings

When a run settles to **`awaiting_review`** and its project has a **preview**
configured (Projects → a project → Add demo recording: a dev command + URL), the
daemon records a short demo of the app — Playwright video + screenshots via
`scripts/record/record-url.mjs`, orchestrated by `libs/server-recording`. The
review card shows that gallery beside the diff. Recording is best-effort and
never blocks or fails a run. You can also run the recorder by hand against any
URL — see `scripts/record/README.md`. Needs `playwright` + Chromium
(`pnpm exec playwright install chromium`) and `ffmpeg` wherever the daemon runs.

## Quick commands

```bash
pnpm start                       # full stack (infra + api + web)
pnpm nx affected -t lint test typecheck build
pnpm nx run-many -t lint test typecheck build   # when no affected base
pnpm nx format:write             # apply prettier
pnpm db:migrate:generate apps/cli/src/database/migrations/<Name>
pnpm db:migrate                  # apply migrations
```

## Skills tooling

Skills are managed with `npx skills` (canonical copies in `.agents/skills/`, symlinked into
`.claude/skills/`, pinned in `skills-lock.json`). Nx skills + MCP come from the official Nx
Claude plugin (`nrwl/nx-ai-agents-config`, enabled in `.claude/settings.json`). To add more:
`npx skills find <query>` then `npx skills add <owner/repo> --skill <name> -y`.
