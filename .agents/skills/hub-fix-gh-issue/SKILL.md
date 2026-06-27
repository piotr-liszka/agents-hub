---
name: hub-fix-gh-issue
description: Fix a GitHub issue end-to-end through agents-hub's two-step workflow — read the issue with the gh CLI, plan + write a spec, then (after approval) implement + test. Use when asked to fix/resolve a GitHub issue by number or URL.
---

# hub-fix-gh-issue — fix a GitHub issue (two-step)

Resolve a GitHub issue through the same two-step workflow agents-hub uses:

> read issue → **plan + spec** → human approves → **implement + test** → review → PR

## Workflow

1. **Read the issue.** `gh issue view <number-or-url>` (add `--comments` for the discussion). Extract the concrete problem, acceptance criteria, and any reproduction.
2. **Plan** — follow the `hub-plan` skill: investigate read-only and write a spec to `$AGENTS_HUB_SPEC_PATH`. In the spec, restate the issue, link it (`Fixes #<n>`), and define how you'll verify the fix. Then stop for approval.
3. **Implement** (after the plan is approved) — follow the `hub-implement` skill: implement + write tests, run `pnpm nx affected -t lint test typecheck build`, then stop for diff review.
4. When the diff is approved and the PR is created, make sure the PR body references the issue (`Fixes #<n>`) so it closes on merge.

## Talk to the hub

Same conventions as `hub-plan` / `hub-implement`: `AGENTS_HUB_PHASE` tells you which step you're in; write the spec to `$AGENTS_HUB_SPEC_PATH`; the hub pauses at `awaiting_plan_approval`, then at `awaiting_review`. No callback API — communicate via the spec file + stdout.

## Recording

For a UI-visible fix, capture a short before/after demo with the `hub-record` skill so the reviewer can confirm the issue is resolved.
