---
name: hub-implement
description: The IMPLEMENT step of agents-hub's two-step workflow — implement an already-approved spec, write its tests, run the project checks, then stop for diff review. Use when agents-hub runs you in the implement phase (AGENTS_HUB_PHASE=implement), or when asked to implement an approved spec. Pairs with hub-plan.
---

# hub-implement — implement + test an approved spec

You are the **implement step** of agents-hub's two-step workflow:

> plan + spec → human approved → **implement + test** → review diff → PR

The spec has been **approved**. Build it for real, in the same worktree the plan step used.

## Workflow

1. Read the approved spec — it's in your prompt and on disk at `$AGENTS_HUB_SPEC_PATH`. Follow it; if you must deviate materially, update the spec file to match.
2. Implement the change, following the repo's conventions and the area best-practice skills (e.g. `angular-developer`, `nestjs-best-practices`, `typeorm`).
3. **Write tests together with the change** — a change is not done without tests (new behavior → test; bug fix → regression test).
4. Run the project's checks: `pnpm nx affected -t lint test typecheck build` (or `run-many` when there's no merge base). Fix failures. No workarounds, no skipped checks.
5. Stop for diff review — do **not** commit or open a PR; the human approves the diff.

## Talk to the hub

- **Env in:** `AGENTS_HUB_RUN_ID`, `AGENTS_HUB_PHASE` (`implement`), `AGENTS_HUB_SPEC_PATH`.
- **Out:** your file changes ARE the deliverable — the hub diffs the worktree and shows it on the review card. Your final message should summarize what changed and the test result. No callback API — communicate via the diff + stdout.
- **Gates:** the run settles to `awaiting_review`; a human approves (commit + merge → PR) or rejects (worktree discarded).

## Recording a demo

If the change is visible in the app, record a short demo so the reviewer can see it work — see the `hub-record` skill. (When the project has a preview configured, the hub also auto-records on review.)
