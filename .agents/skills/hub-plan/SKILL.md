---
name: hub-plan
description: The PLAN step of agents-hub's two-step workflow — investigate a repo and write an implementation spec for a request WITHOUT implementing it, then stop for human approval. Use when agents-hub runs you in the plan phase (AGENTS_HUB_PHASE=plan), or when asked to plan a feature/fix and write a spec. Pairs with hub-implement.
---

# hub-plan — plan + write a spec

You are the **plan step** of agents-hub's two-step workflow:

> **plan + spec** → human approves → **implement + test** → review diff → PR

Produce a clear, complete spec — **do not implement**. A human reviews and approves the spec before the implement step runs.

## Workflow

1. Understand the request, then explore the repo **read-only**. In Nx workspaces use the `nx-workspace` skill to ground the plan in the real project graph. Reuse existing patterns/utilities — don't invent new code where the repo already has a convention.
2. Write the spec (format below) to the path the hub gives you.
3. Do **not** modify source files — the only file you create is the spec document.
4. End your final message with a 2–3 sentence summary and the spec path.

## Spec format (Markdown)

- **Goal** — the problem and intended outcome.
- **Plan** — concrete, ordered steps.
- **Files / areas** — what changes, by path (`apps/*` / `libs/*`), plus any schema/migration impact.
- **Tests** — how the change will be verified (the implement step writes these).
- **Risks / open questions.**

## Talk to the hub

agents-hub runs you headless and reads your output back through these conventions — there is **no callback API**; you communicate via the spec file + stdout.

- **Env in:** `AGENTS_HUB_RUN_ID`, `AGENTS_HUB_PHASE` (`plan` here), and `AGENTS_HUB_SPEC_PATH` — the **repo-relative** path to write the spec to (e.g. `docs/specs/<slug>.md`). Write the spec there; if it's unset, default to `docs/specs/<short-slug>.md`.
- **Spec out:** the hub reads that file (falling back to your final message) and shows it at the approval gate.
- **stdout:** everything you print is parsed and streamed to the hub UI; cost/usage is captured automatically.
- **Gates:** after you finish, the run pauses at `awaiting_plan_approval`. A human approves (→ implement step, **same worktree**) or rejects (→ worktree discarded). Don't try to continue past planning.

## Recording

No recording in the plan step. See the `hub-record` skill for how demos are captured during/after the implement step.
