#!/usr/bin/env node
// Records a short demo of a running web app and writes it as review media.
//
// Mechanism (no desktop capture — fully headless):
//   1. Playwright launches its own Chromium, navigates --url, and records the
//      *page* with its built-in screencast -> WebM. Screenshots are snapped
//      along the way (fixed walkthrough) or by a --spec module you provide.
//   2. ffmpeg transcodes the WebM -> H.264 MP4 (yuv420p, +faststart) so it
//      plays inline anywhere. If ffmpeg is missing the WebM is kept as-is
//      (browsers play WebM too) so a recording is never lost.
//   3. A manifest.json listing the produced files is written into --out so the
//      caller (the daemon, or you) can register them without guessing.
//
// Because it captures the browser tab and not the screen, it has zero X11 /
// Wayland dependency and runs the same locally and in CI.
//
// Usage:
//   node scripts/record/record-url.mjs --url http://localhost:4200 --out ./media
//   node scripts/record/record-url.mjs --url http://localhost:4200 --out ./media \
//     --name dashboard --seconds 10
//   node scripts/record/record-url.mjs --url http://localhost:4200 --out ./media \
//     --spec ./scripts/record/walkthroughs/my-flow.mjs
//
// A --spec module default-exports `async (page, ctx) => {…}`, where `ctx` is
// `{ url, outDir, shot(label) }`. Drive `page` (Playwright Page) to click
// through the flow your change touched; call `shot('after-save')` to capture a
// screenshot. Keep it short so the clip stays small.
//
// Requirements: the `playwright` package + a Chromium browser
// (`pnpm exec playwright install chromium`). `ffmpeg` is optional but
// recommended.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i !== -1 && i + 1 < args.length ? args[i + 1] : fallback;
};

const url = flag('--url');
const outDirArg = flag('--out');
const name = (flag('--name', 'demo') ?? 'demo').replace(/[^a-z0-9._-]+/gi, '-');
const seconds = Math.max(1, Number.parseInt(flag('--seconds', '8') ?? '8', 10) || 8);
const width = Number.parseInt(flag('--width', '1280') ?? '1280', 10) || 1280;
const height = Number.parseInt(flag('--height', '720') ?? '720', 10) || 720;
const specArg = flag('--spec');

if (!url || !outDirArg) {
  console.error(
    'Usage: record-url.mjs --url <url> --out <dir> [--name <slug>] [--seconds <n>] [--spec <module>]',
  );
  process.exit(2);
}

const outDir = resolve(outDirArg);
const webmDir = join(outDir, '.webm');

// `playwright` is resolved lazily so the missing-dependency message is clear
// rather than a bare module-not-found at the top of the file.
let chromium;
try {
  ({ chromium } = await import('playwright'));
} catch {
  console.error(
    "record-url: the 'playwright' package is not installed. Run `pnpm add -D playwright` and `pnpm exec playwright install chromium`.",
  );
  process.exit(3);
}

mkdirSync(outDir, { recursive: true });
rmSync(webmDir, { recursive: true, force: true });
mkdirSync(webmDir, { recursive: true });

const screenshots = [];
const shot = async (page, label) => {
  const file = `${name}-${label}.png`;
  await page.screenshot({ path: join(outDir, file), fullPage: false });
  screenshots.push(file);
};

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width, height },
  recordVideo: { dir: webmDir, size: { width, height } },
});
const page = await context.newPage();

let webmPath;
try {
  await page.goto(url, { waitUntil: 'load', timeout: 30_000 });

  if (specArg) {
    // Custom walkthrough: hand the page to the module and let it drive.
    const specPath = isAbsolute(specArg) ? specArg : resolve(specArg);
    const mod = await import(pathToFileURL(specPath).href);
    const run = mod.default ?? mod.walkthrough;
    if (typeof run !== 'function') {
      throw new Error(
        `--spec module ${specArg} must default-export an async (page, ctx) => {} function`,
      );
    }
    await run(page, { url, outDir, shot: (label) => shot(page, label) });
  } else {
    // Fixed walkthrough: snap a few frames while scrolling top -> bottom over
    // the requested duration, so the clip shows the whole page.
    const frames = 3;
    const stepMs = Math.round((seconds * 1000) / frames);
    for (let i = 0; i < frames; i++) {
      await shot(page, String(i + 1).padStart(2, '0'));
      await page.evaluate((f) => {
        const max = document.body.scrollHeight - window.innerHeight;
        window.scrollTo({ top: (max * f) / 2, behavior: 'smooth' });
      }, i);
      await page.waitForTimeout(stepMs);
    }
  }

  // Closing the context flushes + finalizes the WebM; resolve its path after.
  await context.close();
  webmPath = await page.video()?.path();
} finally {
  await browser.close().catch(() => undefined);
}

if (!webmPath) {
  console.error('record-url: no video was produced (did the page load?).');
  rmSync(webmDir, { recursive: true, force: true });
  process.exit(4);
}

// Transcode WebM -> MP4 when ffmpeg is available; otherwise keep the WebM.
const videos = [];
const mp4File = `${name}.mp4`;
let transcoded = false;
try {
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-i',
      webmPath,
      '-vf',
      `scale=${width}:-2`,
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-crf',
      '30',
      '-preset',
      'veryfast',
      '-movflags',
      '+faststart',
      '-an',
      join(outDir, mp4File),
    ],
    { stdio: 'ignore' },
  );
  videos.push(mp4File);
  transcoded = true;
} catch {
  // ffmpeg missing or failed — fall back to the raw WebM as the video artifact.
  const webmFile = `${name}.webm`;
  copyFileSync(webmPath, join(outDir, webmFile));
  videos.push(webmFile);
  console.warn('record-url: ffmpeg unavailable — kept the raw .webm (still web-playable).');
}

rmSync(webmDir, { recursive: true, force: true });

const manifest = {
  url,
  name,
  createdAt: new Date().toISOString(),
  transcoded,
  videos: videos.map((file) => ({ kind: 'video', file, bytes: sizeOf(join(outDir, file)) })),
  screenshots: screenshots.map((file) => ({
    kind: 'screenshot',
    file,
    bytes: sizeOf(join(outDir, file)),
  })),
};
const manifestPath = join(outDir, 'manifest.json');
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

console.log(
  `record-url: wrote ${videos.length} video + ${screenshots.length} screenshot(s) to ${outDir}`,
);
console.log(`record-url: manifest ${manifestPath}`);

function sizeOf(path) {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}
