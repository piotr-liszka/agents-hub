---
name: self-review
description: Self-review your own changes before requesting approval or opening a PR. Use after implementing a change and writing its tests, as the "self review" gate in the plan → approve → implement+tests → self-review → approve → PR flow. Verifies the diff against project conventions and the installed best-practice skills (angular-developer, nestjs-best-practices, typeorm, vitest, testing), runs automated checks (lint, test, typecheck, build, format), confirms tests actually cover the change, and flags workarounds. Also use when the user says "self review", "review my changes", or "is this ready for a PR".
---

# Self Review

You are reviewing **your own work** before handing it back for approval. Be your own harshest critic — the goal is to catch problems now, not in review. Produce a findings list and a clear verdict: **ready** or **not ready** for a PR.

This is the `self review` step of the standard flow (see `AGENTS.md`):

> plan → approve → implement & write tests → **self review** → approve → PR

Do not open a PR from this skill. End with a verdict; the human approves before the PR is created.

## Step 1 — Establish scope

1. Determine the base. On a feature branch: `git diff --merge-base main --name-only` (substitute the real default branch). If there is no base commit yet (fresh repo / first change), review the working tree: `git status --short` and `git diff` / `git diff --staged`.
2. List every changed file and categorize it:
   - **backend** — `apps/api`, `apps/cli`, `libs/server-*`
   - **frontend** — `apps/web`
   - **shared** — `libs/shared`
   - **data** — TypeORM entities, migrations, `data-source.ts`
   - **infra** — `infra/`, `docker-compose`, env files
   - **tests** — `*.spec.ts`, `*.test.ts`, e2e specs
3. Load the matching best-practice skill for each category present and review against it:
   - frontend → `angular-developer`
   - backend → `nestjs-best-practices`
   - data → `typeorm`
   - any tests → `vitest` (unit) + `testing` (general); web e2e → `webapp-testing`
4. Read `AGENTS.md` — every project rule there is in scope.

## Step 2 — Run automated checks

Prefer affected scope; fall back to run-many if no merge base exists.

```bash
pnpm nx affected -t lint test typecheck build   # feature branch
# or, if affected base is unavailable:
pnpm nx run-many -t lint test typecheck build
pnpm nx format:check                            # prettier drift
```

Treat each failure as a finding **before** the manual checklist:

- **typecheck** failure → **Blocker**. Quote the error and file.
- **test** failure → **Blocker**. Name the test and the error.
- **lint** failure → **High**. Quote the rule and file.
- **build** failure → **Blocker**.
- **format:check** failure → **Medium**. Run `pnpm nx format:write` to fix, then list what changed.

> If a target does not exist yet (e.g. no `test`/`typecheck` target is wired on a project), say so explicitly and flag missing test tooling as a **Medium** finding rather than silently passing.

## Step 3 — Manual review against conventions

Mark each item ✅ Pass / ❌ Fail / ➖ N/A. **Verify — do not assume a category "probably" passes.**

### Architecture & boundaries
- [ ] Thin apps, fat libs — real logic lives in `libs/`, not `apps/`. New domain/feature code added to (or factored into) a lib, not dumped in an app.
- [ ] No cross-boundary imports that violate `@nx/enforce-module-boundaries` / project tags.
- [ ] Imports use workspace path aliases (`@agents-hub/*`), not deep relative paths across projects.
- [ ] No new circular dependencies (`pnpm nx graph` if unsure).

### Correctness
- [ ] The change does what the plan/spec said; no scope creep, no half-finished branches.
- [ ] Edge cases and error paths handled; no swallowed errors.
- [ ] No obvious bugs: off-by-one, null/undefined, await missing, race conditions, unhandled promise rejections.

### Backend (NestJS) — per `nestjs-best-practices`
- [ ] DTOs validated (`class-validator`); proper pipes/guards/interceptors; no business logic in controllers.
- [ ] Services hold business logic; DB access via repositories; DI used correctly (no `new` of providers).
- [ ] Config via `@nestjs/config`; no hardcoded secrets/connection strings.

### Data (TypeORM) — per `typeorm`
- [ ] Schema changes ship a **migration** (`pnpm db:migrate:generate`); no `synchronize: true` in non-dev.
- [ ] Entities/relations correct; indexes where needed; naming strategy respected.
- [ ] No N+1 queries introduced; transactions used where multiple writes must be atomic.

### Frontend (Angular) — per `angular-developer`
- [ ] Signals for state; `OnPush`/standalone where appropriate; no manual subscriptions left unsubscribed.
- [ ] No logic in templates that belongs in the component/service; accessibility (ARIA) preserved.

### Tests — per `vitest` / `testing`
- [ ] Every new behavior has a test; bug fixes include a regression test.
- [ ] Tests are **healthy**: no `.skip`/`.only`, no commented-out tests, real assertions (not just "does not throw"), deterministic (no real network/time/random).
- [ ] Tests actually exercise the changed lines (would they fail if the change were reverted?).

### Hygiene & no workarounds
- [ ] No leftover `console.log`, debugger, TODO/FIXME, or commented-out code.
- [ ] **No workarounds**: no `any` to dodge types, no `// eslint-disable` without justification, no `--force`, no skipped checks, no "temporary" hacks. If a real constraint forced a compromise, call it out explicitly as a finding.
- [ ] No secrets, tokens, or `.env` values committed.
- [ ] Public APIs / changed behavior documented where the repo documents them.

## Step 4 — Verdict

```markdown
## Self Review — {branch} — {date}

**Automated checks:** lint ✅ · test ✅ · typecheck ✅ · build ✅ · format ✅

### Findings
- 🔴 Blocker — {file}:{line} — {what & why} → {fix}
- 🟠 High — ...
- 🟡 Medium — ...
- 🟢 Nit — ...

### Verdict
✅ READY for PR — all checks green, no Blocker/High findings, tests cover the change.
— or —
❌ NOT READY — {N} blocking items above. Fix, re-run self-review, then request approval.
```

If **NOT READY**, fix the findings yourself, re-run Step 2, and re-issue the verdict. Only hand back to the human for the `approve → PR` step once the verdict is **READY**.
