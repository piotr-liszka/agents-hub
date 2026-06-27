---
name: hub-record
description: Record a short video + screenshots of a running web app (or any URL) for an agents-hub review. Use when you need a visual demo/proof of a change, want to take a screenshot, or record a walkthrough of the app. Wraps scripts/record/record-url.mjs (Playwright → mp4 + PNGs) and documents how agents-hub auto-records a demo when a run reaches review.
---

# hub-record — record a demo (video + screenshots)

agents-hub can capture a short Playwright video + screenshots of a running app. There are two paths.

## 1. By hand — the recorder script

```bash
node scripts/record/record-url.mjs --url <url> --out <dir> [--name <slug>] [--seconds <n>] [--spec <module>]
```

- `--url` (required) — the app URL to open; the recorder polls it for readiness.
- `--out` (required) — output dir. Writes `<name>.mp4` (falls back to `<name>.webm` when `ffmpeg` is missing), `<name>-NN.png`, and `manifest.json`.
- `--name` (default `demo`), `--seconds` (default `8`, fixed scroll walkthrough), `--width`/`--height` (default `1280×720`).
- `--spec <module>` — a custom walkthrough: an ESM module that default-exports `async (page, ctx) => {}`, where `ctx.shot('label')` snaps a screenshot. Use this to click through a specific flow.

Requires `playwright` + Chromium (`pnpm exec playwright install chromium`) and, for mp4, `ffmpeg`.

Start the app yourself first (e.g. the project's dev command) so `--url` responds, run the recorder, then stop the app.

## 2. Automatic — review recording

When a run reaches review (`awaiting_review`) and its project has a **preview** configured (Projects → a project → Add demo recording: a dev command + URL), the daemon boots the app from the run's worktree, records a demo, tears it down, and shows the gallery on the review card. This is best-effort and never blocks a run — you don't trigger it; just keep the preview command working.

## Tips

- Keep recordings short and deterministic.
- A custom `--spec` walkthrough is the right tool to show a NEW UI flow your change adds.
- Screenshots are great cheap proof; reach for video when motion/interaction matters.
