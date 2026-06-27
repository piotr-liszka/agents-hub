import { type ChildProcess, spawn } from 'node:child_process';
import type { AgentEvent, RunResult } from '@agents-hub/shared';
import type { AgentAdapter, RunRequest, SpawnSpec } from './adapter';

/** Per-run overrides for {@link ProcessManager.start}. */
export interface StartOptions {
  /**
   * Optional hook to rewrite the adapter's {@link SpawnSpec} before spawning —
   * e.g. to wrap the CLI invocation in `docker run`. The returned spec is
   * spawned verbatim; stdout/stderr parsing is unaffected.
   */
  transformSpec?: (spec: SpawnSpec) => SpawnSpec;
}

/** Tunables for {@link ProcessManager}; sensible defaults provided. */
export interface ProcessManagerOptions {
  /** ms to wait after SIGINT before escalating to SIGTERM. Default 3000. */
  sigtermGraceMs?: number;
  /** ms to wait after SIGTERM before escalating to SIGKILL. Default 3000. */
  sigkillGraceMs?: number;
}

interface RunningChild {
  child: ChildProcess;
  /** Timers scheduled for escalation during cancel, cleared on exit. */
  escalationTimers: NodeJS.Timeout[];
}

/**
 * Spawns and supervises agent CLI processes, wiring their stdout/stderr
 * through an adapter's parser and emitting normalized {@link AgentEvent}s.
 *
 * Framework-agnostic on purpose (no Nest decorators) so it is trivially
 * unit-testable; the api wraps it in an injectable service.
 */
export class ProcessManager {
  private readonly children = new Map<string, RunningChild>();
  private readonly sigtermGraceMs: number;
  private readonly sigkillGraceMs: number;

  constructor(opts: ProcessManagerOptions = {}) {
    this.sigtermGraceMs = opts.sigtermGraceMs ?? 3000;
    this.sigkillGraceMs = opts.sigkillGraceMs ?? 3000;
  }

  /**
   * Spawn a run, stream normalized events to `onEvent`, and resolve with the
   * terminal {@link RunResult}. The promise resolves (never rejects) for spawn
   * failures too — those are surfaced as an `error` event plus an `error`
   * run_result, so callers get a single uniform completion signal.
   */
  start(
    adapter: AgentAdapter,
    req: RunRequest,
    onEvent: (e: AgentEvent) => void,
    opts: StartOptions = {},
  ): Promise<{ runId: string; result: RunResult }> {
    return new Promise((resolve) => {
      const parser = adapter.createParser(req.runId);
      const built = adapter.buildSpawn(req);
      const spec = opts.transformSpec ? opts.transformSpec(built) : built;

      let finalResult: RunResult | undefined;
      let settled = false;

      // Capture the first run_result we emit as the authoritative outcome.
      const emit = (e: AgentEvent): void => {
        if (e.kind === 'run_result' && !finalResult) {
          finalResult = {
            runId: e.runId,
            status: e.status,
            isError: e.isError,
            finalText: e.finalText,
            durationMs: e.durationMs,
            numTurns: e.numTurns,
            costUsd: e.costUsd,
            sessionId: e.sessionId,
          };
        }
        onEvent(e);
      };

      const settle = (): void => {
        if (settled) {
          return;
        }
        settled = true;
        const result: RunResult = finalResult ?? {
          runId: req.runId,
          status: 'error',
          isError: true,
        };
        resolve({ runId: req.runId, result });
      };

      let child: ChildProcess;
      try {
        child = spawn(spec.cmd, spec.args, {
          cwd: spec.cwd,
          env: spec.env,
          // detached so we get our own process group and can signal the whole
          // group (negative pid) to also kill tool subprocesses.
          detached: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err) {
        // Synchronous spawn failure (e.g. bad cwd). Stamp both synthetic events
        // through the parser so their `seq` stays on the single monotonic
        // sequence the DB persists and the web client dedups on.
        emit(parser.error('spawn', `spawn failed: ${(err as Error).message}`, false));
        emit(parser.errorResult());
        settle();
        return;
      }

      const entry: RunningChild = { child, escalationTimers: [] };
      this.children.set(req.runId, entry);

      child.stdout?.on('data', (chunk: Buffer) => {
        for (const e of parser.push(chunk)) {
          emit(e);
        }
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        for (const e of parser.onStderr(chunk)) {
          emit(e);
        }
      });

      // Asynchronous spawn failure (e.g. ENOENT for a bad binPath). Stamp via
      // the parser so this out-of-band error carries a parser-consistent seq
      // (no sentinel) — the terminal run_result is still synthesized by
      // parser.onExit() in the close handler below.
      child.on('error', (err: Error) => {
        emit(parser.error('spawn', `process error: ${err.message}`, false));
      });

      child.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
        // Drain any buffered partial line, then synthesize a result if needed.
        for (const e of parser.flush()) {
          emit(e);
        }
        for (const e of parser.onExit(code, signal)) {
          emit(e);
        }
        this.clearTimers(entry);
        this.children.delete(req.runId);
        settle();
      });
    });
  }

  /** True while the run's process is tracked (alive). */
  isRunning(runId: string): boolean {
    return this.children.has(runId);
  }

  /** Number of currently tracked runs. */
  runningCount(): number {
    return this.children.size;
  }

  /**
   * Cancel a run with escalating signals to the whole process GROUP:
   * SIGINT → (grace) → SIGTERM → (grace) → SIGKILL. Killing the group ensures
   * tool subprocesses spawned by the agent also die. No-op if not running.
   */
  cancel(runId: string): void {
    const entry = this.children.get(runId);
    if (!entry) {
      return;
    }
    this.signalGroup(entry, 'SIGINT');

    const t1 = setTimeout(() => {
      if (this.children.has(runId)) {
        this.signalGroup(entry, 'SIGTERM');
        const t2 = setTimeout(() => {
          if (this.children.has(runId)) {
            this.signalGroup(entry, 'SIGKILL');
          }
        }, this.sigkillGraceMs);
        // Don't keep the event loop alive purely for the escalation timer.
        if (typeof t2.unref === 'function') t2.unref();
        entry.escalationTimers.push(t2);
      }
    }, this.sigtermGraceMs);
    if (typeof t1.unref === 'function') t1.unref();
    entry.escalationTimers.push(t1);
  }

  /** Cancel every running process (e.g. on shutdown). */
  cancelAll(): void {
    for (const runId of [...this.children.keys()]) {
      this.cancel(runId);
    }
  }

  private clearTimers(entry: RunningChild): void {
    for (const t of entry.escalationTimers) {
      clearTimeout(t);
    }
    entry.escalationTimers = [];
  }

  /**
   * Signal the process group. With `detached: true` the child is a group
   * leader whose pgid equals its pid, so we signal `-pid`. Falls back to
   * signaling the child directly if the group signal fails.
   */
  private signalGroup(entry: RunningChild, signal: NodeJS.Signals): void {
    const pid = entry.child.pid;
    if (pid == null) {
      return;
    }
    try {
      process.kill(-pid, signal);
    } catch {
      // Group may already be gone, or platform lacks group semantics; try the
      // child directly as a best effort.
      try {
        entry.child.kill(signal);
      } catch {
        /* already dead — ignore */
      }
    }
  }
}
