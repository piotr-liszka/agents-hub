# server-recording

Orchestrates **review demo recordings**. When a run settles to `awaiting_review`
and its project has a [preview](../shared/src/lib/runtime.ts) recipe configured,
`RecordingService.recordRun(...)`:

1. boots the app from the run's worktree (`preview.cmd`, cwd = worktree, in its
   own process group),
2. polls `preview.url` until it answers (or times out),
3. runs the repo's recorder script (`scripts/record/record-url.mjs`) against the
   URL — Playwright video + screenshots → ffmpeg MP4,
4. tears the preview server down (SIGTERM → SIGKILL on the group), and
5. returns the produced media (read from the recorder's `manifest.json`).

Recordings are **serialized** so parallel runs don't fight over the preview port.

The heavy lifting lives in the standalone script (so it's also runnable by hand
or by an agent — see `scripts/record/README.md`); this lib only orchestrates it.
The side-effecting primitives (spawn / probe / recorder / teardown) sit behind
the `RecordingOps` seam so the orchestration is unit-tested without real
processes.

## Config

- `RECORD_SCRIPT_PATH` — absolute path to the recorder script. Defaults to
  `<cwd>/scripts/record/record-url.mjs` (correct when the daemon runs from the
  workspace root, as `pnpm start` / `pnpm dev:api` do).
