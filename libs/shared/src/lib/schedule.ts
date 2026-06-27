/**
 * Platform-agnostic schedule value-types.
 *
 * Canonical home for the schedule unions/interfaces consumed by both the
 * server (entity column types) and the web app. MUST NOT import typeorm or
 * nestjs.
 */

/**
 * What to do when a schedule fires while a previous run it spawned is still
 * active (status queued|running):
 *  - skip:             do nothing this tick (leave the active run alone).
 *  - queue:            launch a new run regardless of the active one.
 *  - cancel-previous:  cancel the active run(s), then launch a fresh one.
 */
export type ScheduleOverlapPolicy = 'skip' | 'queue' | 'cancel-previous';

/**
 * The run specification a schedule carries inline (there is no JobDefinition
 * entity). Mirrors the launch dto minus trigger/scheduleId, which the
 * scheduler injects when it fires.
 */
export interface ScheduleSpec {
  projectId: string;
  backendId: string;
  prompt: string;
  model?: string;
  permissionProfileId?: string;
  permissionMode?: string;
}
