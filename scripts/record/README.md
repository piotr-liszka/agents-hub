# Review recording (`record-url.mjs`)

Records a short demo of a **running web app** and writes it as review media:
one MP4 plus a few screenshots. Built on tooling we already have — Playwright
(driving its own Chromium) and `ffmpeg`. **No desktop capture, no upload libs.**

It captures the browser tab, not the screen, so it is fully headless and runs
the same locally and in CI (no X11 / Wayland dependency).

## How it's used in agents-hub

When an agent run finishes with file changes it settles to **`awaiting_review`**
("Ready to review"). If the run's project has a **preview** configured
(Projects → a project → Preview: a dev command + URL), the daemon automatically:

1. boots the app from the run's git worktree (`preview.cmd`, cwd = worktree),
2. waits for `preview.url` to respond,
3. runs this script against that URL,
4. tears the server down, and
5. registers the produced MP4/PNGs as run artifacts.

The review card then shows the **video + screenshot gallery** beside the diff.
Failure is non-fatal — a run is never blocked by recording.

## Run it by hand

```bash
# App already running on :4200 → writes media + manifest.json into ./media
node scripts/record/record-url.mjs --url http://localhost:4200 --out ./media

# Name it and record a little longer
node scripts/record/record-url.mjs --url http://localhost:4200 --out ./media \
  --name dashboard --seconds 10

# Drive a specific flow with a walkthrough module (see below)
node scripts/record/record-url.mjs --url http://localhost:4200 --out ./media \
  --spec ./scripts/record/walkthroughs/my-flow.mjs
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--url` | _(required)_ | URL to navigate + poll. |
| `--out` | _(required)_ | Output directory for media + `manifest.json`. |
| `--name` | `demo` | Filename slug (`<name>.mp4`, `<name>-01.png`, …). |
| `--seconds` | `8` | Fixed-walkthrough duration. |
| `--width` / `--height` | `1280` / `720` | Capture viewport + video size. |
| `--spec` | _(none)_ | Path to a walkthrough module (overrides the fixed walk). |

## Output

```
<out>/
  <name>.mp4            # H.264 MP4 (or <name>.webm if ffmpeg is unavailable)
  <name>-01.png …       # screenshots
  manifest.json         # { url, name, videos[], screenshots[], transcoded }
```

The daemon reads `manifest.json` to register artifacts; nothing else parses
stdout.

## Walkthrough modules (`--spec`)

For a change that needs a specific click-through, default-export an async
function. It receives the Playwright `page` and a small context:

```js
// scripts/record/walkthroughs/my-flow.mjs
export default async function walkthrough(page, { url, outDir, shot }) {
  await page.getByRole('button', { name: 'New task' }).click();
  await shot('dialog-open'); // -> <out>/<name>-dialog-open.png
  await page.getByLabel('Prompt').fill('Add a button');
  await page.getByRole('button', { name: 'Launch' }).click();
  await page.waitForTimeout(2000);
  await shot('launched');
}
```

The video records the whole session; `shot(label)` adds named screenshots.

## Requirements

- `playwright` + a Chromium browser: `pnpm exec playwright install chromium`
  (installed as a dev dependency at the repo root).
- `ffmpeg` on PATH (optional) — without it the raw WebM is kept, which browsers
  still play inline. H.264 MP4 (`yuv420p`) is preferred for the widest support.
- These must exist **wherever the daemon runs** (same rule as the agent CLIs and
  target repos — see `README.md`).
