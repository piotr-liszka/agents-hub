import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { MediaArtifactKind, ProjectPreview } from '@agents-hub/shared';

/** Default time to wait for the preview URL to respond before giving up. */
export const DEFAULT_READY_TIMEOUT_MS = 60_000;
/** How often the readiness loop re-probes the URL. */
const PROBE_INTERVAL_MS = 500;
/** Grace period between SIGTERM and SIGKILL when stopping the preview server. */
const STOP_GRACE_MS = 2_000;

/** One produced media file, resolved to an absolute path. */
export interface RecordedFile {
  kind: MediaArtifactKind;
  /** Base name of the file within the output directory. */
  file: string;
  /** Absolute path on disk. */
  path: string;
  /** Size in bytes (0 when unknown). */
  bytes: number;
  /** Extra metadata carried from the recorder manifest. */
  meta: Record<string, unknown>;
}

/** The media a single recording produced. */
export interface RecordedMedia {
  videos: RecordedFile[];
  screenshots: RecordedFile[];
}

/** Inputs for one recording. */
export interface RecordRunOptions {
  /** Absolute path of the run's worktree — the preview command's cwd. */
  worktreePath: string;
  /** The project's preview recipe (command + URL). */
  preview: ProjectPreview;
  /** Directory the media + manifest are written into. */
  outDir: string;
  /** Filename slug for the produced files. Defaults to 'demo'. */
  name?: string;
  /** Fixed-walkthrough duration in seconds (recorder default when omitted). */
  seconds?: number;
  /** Optional walkthrough module path passed to the recorder's `--spec`. */
  specPath?: string;
}

/** Handle to a running preview server, used to stop it again. */
export interface PreviewHandle {
  pid?: number;
  kill: () => void;
}

/**
 * Side-effecting primitives, isolated behind an interface so the orchestration
 * (readiness wait, serialization, teardown) is unit-testable without spawning
 * real processes or opening sockets.
 */
export interface RecordingOps {
  startPreview(cmd: string, cwd: string): PreviewHandle;
  stopPreview(handle: PreviewHandle): Promise<void>;
  /** True when the URL answered (any HTTP status = server up). */
  probe(url: string): Promise<boolean>;
  runRecorder(nodeBin: string, scriptPath: string, args: string[]): Promise<void>;
  /** Parse the recorder's manifest, or null when it is missing/unreadable. */
  readManifest(outDir: string): Promise<RecordedMedia | null>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

/**
 * Build the argv passed to the recorder script. Pure so it can be asserted
 * directly. `--name` is always set; `--seconds`/`--spec` only when provided.
 */
export function buildRecorderArgs(opts: {
  url: string;
  outDir: string;
  name: string;
  seconds?: number;
  specPath?: string;
}): string[] {
  const args = ['--url', opts.url, '--out', opts.outDir, '--name', opts.name];
  if (opts.seconds != null) {
    args.push('--seconds', String(opts.seconds));
  }
  if (opts.specPath) {
    args.push('--spec', opts.specPath);
  }
  return args;
}

/**
 * Records a short demo of a run's app for review. Boots the project's preview
 * server from the worktree, waits for its URL, runs the repo's recorder script
 * (`scripts/record/record-url.mjs`), then tears the server down. Recordings are
 * serialized so parallel runs don't fight over the preview port.
 *
 * The heavy lifting (Playwright + ffmpeg) lives in the standalone script so it
 * is also runnable by hand / by an agent; this service only orchestrates it.
 */
@Injectable()
export class RecordingService {
  private readonly logger = new Logger(RecordingService.name);
  private readonly ops: RecordingOps;
  /** Serializes recordings: each waits for the previous to finish (any outcome). */
  private chain: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly config: ConfigService,
    @Optional() ops?: RecordingOps,
  ) {
    this.ops = ops ?? createDefaultOps(this.logger);
  }

  /** Absolute path to the recorder script (override with RECORD_SCRIPT_PATH). */
  private get scriptPath(): string {
    return (
      this.config.get<string>('RECORD_SCRIPT_PATH') ??
      join(process.cwd(), 'scripts', 'record', 'record-url.mjs')
    );
  }

  /** Record a run's app, returning the produced media. Never runs concurrently. */
  recordRun(opts: RecordRunOptions): Promise<RecordedMedia> {
    const next = this.chain.then(
      () => this.doRecord(opts),
      () => this.doRecord(opts),
    );
    // Keep the chain alive regardless of this recording's outcome.
    this.chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async doRecord(opts: RecordRunOptions): Promise<RecordedMedia> {
    const { worktreePath, preview, outDir, name = 'demo', seconds, specPath } = opts;
    if (!preview?.cmd || !preview?.url) {
      throw new Error('recordRun: preview.cmd and preview.url are required');
    }

    await mkdir(outDir, { recursive: true });
    this.logger.log(`Recording ${preview.url} (cmd: ${preview.cmd}) → ${outDir}`);
    const handle = this.ops.startPreview(preview.cmd, worktreePath);
    try {
      await this.waitForUrl(preview.url, preview.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS);
      const args = buildRecorderArgs({ url: preview.url, outDir, name, seconds, specPath });
      await this.ops.runRecorder(process.execPath, this.scriptPath, args);
      const media = await this.ops.readManifest(outDir);
      return media ?? { videos: [], screenshots: [] };
    } finally {
      await this.ops.stopPreview(handle).catch((err: unknown) => {
        const m = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Failed to stop preview server: ${m}`);
      });
    }
  }

  /** Poll the URL until it answers or the timeout elapses (then throw). */
  private async waitForUrl(url: string, timeoutMs: number): Promise<void> {
    const deadline = this.ops.now() + timeoutMs;
    while (this.ops.now() < deadline) {
      if (await this.ops.probe(url)) {
        return;
      }
      await this.ops.sleep(PROBE_INTERVAL_MS);
    }
    throw new Error(`preview URL ${url} did not become ready within ${timeoutMs}ms`);
  }
}

/** Production implementation of the side-effecting primitives. */
function createDefaultOps(logger: Logger): RecordingOps {
  return {
    startPreview(cmd, cwd) {
      // `detached` makes the child a process-group leader so we can later kill
      // the whole tree (the shell + the dev server it spawns) with one signal.
      const child = spawn(cmd, { cwd, shell: true, detached: true, stdio: 'ignore' });
      child.on('error', (err) => logger.warn(`Preview server error: ${err.message}`));
      return {
        pid: child.pid,
        kill: () => child.kill('SIGKILL'),
      };
    },
    async stopPreview(handle) {
      const { pid } = handle;
      if (pid == null) {
        handle.kill();
        return;
      }
      // Signal the whole process group (negative pid), escalating to SIGKILL.
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        /* already gone */
      }
      await delay(STOP_GRACE_MS);
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
    },
    async probe(url) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3_000);
      try {
        const res = await fetch(url, { signal: controller.signal, redirect: 'manual' });
        // Any HTTP response means the server is up — even a 4xx/redirect.
        return res.status > 0;
      } catch {
        return false;
      } finally {
        clearTimeout(timer);
      }
    },
    runRecorder(nodeBin, scriptPath, args) {
      return new Promise<void>((resolve, reject) => {
        const child = spawn(nodeBin, [scriptPath, ...args], {
          stdio: 'inherit',
          cwd: process.cwd(),
        });
        child.on('error', reject);
        child.on('exit', (code) =>
          code === 0 ? resolve() : reject(new Error(`recorder exited with code ${code}`)),
        );
      });
    },
    async readManifest(outDir) {
      try {
        const raw = await readFile(join(outDir, 'manifest.json'), 'utf8');
        const parsed = JSON.parse(raw) as {
          videos?: { file: string; bytes?: number }[];
          screenshots?: { file: string; bytes?: number }[];
        };
        const toFiles = (
          items: { file: string; bytes?: number }[] | undefined,
          kind: MediaArtifactKind,
        ): RecordedFile[] =>
          (items ?? []).map((it) => ({
            kind,
            file: it.file,
            path: join(outDir, it.file),
            bytes: it.bytes ?? 0,
            meta: {},
          }));
        return {
          videos: toFiles(parsed.videos, 'video'),
          screenshots: toFiles(parsed.screenshots, 'screenshot'),
        };
      } catch {
        return null;
      }
    },
    sleep: (ms) => delay(ms),
    now: () => Date.now(),
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    if (typeof t.unref === 'function') t.unref();
  });
}
