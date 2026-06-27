import { Injectable, Logger } from '@nestjs/common';
import { RunSupportService } from './run-support.service';

/** A waiter parked until both a global and a per-backend slot are free. */
interface Waiter {
  backendId: string;
  resolve: () => void;
}

/**
 * Simple in-process concurrency gate for TOP-LEVEL launches (manual + schedule)
 * only. It honors two limits read live from the DB on each admission attempt:
 *  - the global `Settings.concurrencyLimit`, and
 *  - the per-backend `AgentBackend.concurrencyLimit`.
 *
 * A launched run is admitted immediately when both a global and a per-backend
 * slot are free; otherwise it is parked FIFO and promoted when a slot frees.
 * The caller marks the run `queued` while parked and `running` on admission.
 *
 * CRITICAL: workflow-internal runs MUST NOT pass through this gate — a workflow
 * already holds no slot here (it is not a "run" itself), but its child step
 * runs go through {@link RunService.runToCompletion}, which bypasses the gate
 * entirely. Routing those through the gate could deadlock once the global limit
 * is saturated by long-lived workflow steps waiting on each other.
 *
 * Single-process, in-memory only: counters reset on restart (acceptable for the
 * local daemon model — there is no cross-process coordination to preserve).
 */
@Injectable()
export class ConcurrencyGate {
  private readonly logger = new Logger(ConcurrencyGate.name);

  /** Global slots in use (admitted-but-not-released top-level runs). */
  private active = 0;
  /** Per-backend slots in use, keyed by backend id. */
  private readonly perBackend = new Map<string, number>();
  /** FIFO queue of parked waiters. */
  private readonly waiters: Waiter[] = [];

  constructor(private readonly support: RunSupportService) {}

  /**
   * Acquire a slot for a top-level run on `backendId`. Resolves immediately
   * when admitted, or after parking FIFO until a slot frees. Returns whether
   * the caller had to wait (so it can flip the run queued → running on
   * promotion) — callers that don't need it can ignore the boolean.
   */
  async acquire(backendId: string): Promise<{ waited: boolean }> {
    if (await this.tryAdmit(backendId)) {
      return { waited: false };
    }
    await new Promise<void>((resolve) => {
      this.waiters.push({ backendId, resolve });
    });
    return { waited: true };
  }

  /**
   * Release the slot held by a `backendId` run on terminal, then drain the FIFO
   * queue promoting any waiter whose global + per-backend slots are now free.
   */
  async release(backendId: string): Promise<void> {
    this.active = Math.max(0, this.active - 1);
    const used = (this.perBackend.get(backendId) ?? 1) - 1;
    if (used <= 0) this.perBackend.delete(backendId);
    else this.perBackend.set(backendId, used);
    await this.drain();
  }

  // --- internals ----------------------------------------------------------

  /** Try to claim a global + per-backend slot now; on success, occupy them. */
  private async tryAdmit(backendId: string): Promise<boolean> {
    const { globalLimit, backendLimit } = await this.limits(backendId);
    const backendUsed = this.perBackend.get(backendId) ?? 0;
    if (this.active >= globalLimit || backendUsed >= backendLimit) {
      return false;
    }
    this.active += 1;
    this.perBackend.set(backendId, backendUsed + 1);
    return true;
  }

  /**
   * Drain the FIFO queue, promoting every waiter whose global + per-backend
   * slots are now free. Repeats full passes until a pass promotes nobody, so a
   * single freed slot can cascade into several eligible waiters across
   * different backends (e.g. when a per-backend limit was raised live, or
   * counters desynced). FIFO fairness is preserved for the GLOBAL limit: a pass
   * stops at the first waiter the global cap blocks so the head is never
   * starved by a later, smaller-backend waiter jumping ahead.
   */
  private async drain(): Promise<void> {
    // Loop passes until one pass admits nobody. Bounded by the queue length
    // each pass (every promotion removes a waiter), so this always terminates.
    for (;;) {
      let promotedThisPass = false;
      let i = 0;
      while (i < this.waiters.length) {
        const { globalLimit } = await this.limits(this.waiters[i].backendId);
        // Guard against `active` exceeding a (possibly lowered) global limit:
        // `>=` holds the line whether active equals or overshoots the cap.
        if (this.active >= globalLimit) break; // global cap reached → stop (FIFO)
        const waiter = this.waiters[i];
        if (await this.tryAdmit(waiter.backendId)) {
          this.waiters.splice(i, 1);
          waiter.resolve();
          promotedThisPass = true;
          continue; // re-scan from the same index after the splice
        }
        i += 1; // this backend is saturated; try the next waiter
      }
      if (!promotedThisPass) break; // nothing left to promote in a full pass
    }
  }

  /** Read the live global + per-backend limits (>= 1). */
  private async limits(backendId: string): Promise<{ globalLimit: number; backendLimit: number }> {
    const settings = await this.support.requireSettings();
    const backend = await this.support.requireBackend(backendId);
    return {
      globalLimit: Math.max(1, settings.concurrencyLimit),
      backendLimit: Math.max(1, backend.concurrencyLimit),
    };
  }
}
