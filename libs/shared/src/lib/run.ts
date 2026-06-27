/**
 * Platform-agnostic run value-types.
 *
 * Canonical home for the run unions/interfaces consumed by both the server
 * (entity column types) and the web app. MUST NOT import typeorm or nestjs.
 */

/**
 * Lifecycle of a run:
 *  - queued:                 created, not yet started.
 *  - running:                the agent process is live.
 *  - awaiting_plan_approval: a two-step run finished its plan phase and wrote a
 *                            spec; waiting for a human to approve before the
 *                            implement phase runs (approve-plan / reject-plan).
 *  - awaiting_review:        finished with file changes pending approve/reject.
 *  - succeeded:              finished cleanly (no changes, or changes merged).
 *  - failed:                 the agent process errored or produced an error result.
 *  - cancelled:              the user cancelled the run.
 *  - rejected:               the changes were reviewed and discarded.
 */
export type RunStatus =
  | 'queued'
  | 'running'
  | 'awaiting_plan_approval'
  | 'awaiting_review'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'rejected';

/**
 * How a run is structured:
 *  - single:   one agent invocation; settles straight to awaiting_review.
 *  - two_step: a plan phase (writes a spec, settles to awaiting_plan_approval)
 *              followed — once a human approves the plan — by an implement phase
 *              in the SAME worktree (settles to awaiting_review).
 */
export type RunMode = 'single' | 'two_step';

/** Which phase of a two-step run is (or was) executing. */
export type RunPhase = 'plan' | 'implement';

/**
 * The resolved backend/model/permission for one phase of a two-step run,
 * captured at launch so the implement phase is deterministic even if the guest
 * Settings change between planning and approval.
 */
export interface TwoStepPhaseConfig {
  backendId: string;
  model: string | null;
  permissionProfileId: string | null;
  permissionMode: string | null;
}

/** Both phase configs of a two-step run, captured at launch. */
export interface TwoStepConfig {
  plan: TwoStepPhaseConfig;
  implement: TwoStepPhaseConfig;
}

/** Where a run's working tree lives (a git worktree, never the live repo). */
export interface RunIsolation {
  /** Isolation strategy; currently always 'worktree'. */
  strategy: string;
  /** Absolute path to the run's git worktree. */
  worktreePath: string;
  /** Branch created for the run (agents-hub/<runId>). */
  branch: string;
  /** SHA the worktree branched from. */
  baseSha: string;
}

/** Token / dollar accounting captured from the CLI's usage + result events. */
export interface RunCost {
  usd?: number;
  inputTokens?: number;
  outputTokens?: number;
}

/**
 * Kinds of artifact a run can produce.
 *  - diff/commit/log: the textual outputs settled at the end of a run.
 *  - video/screenshot: review media recorded against the project's running app
 *    (see {@link ProjectPreview}). File-backed under `${runsRoot}/<id>/media/`.
 */
export type ArtifactKind = 'diff' | 'commit' | 'log' | 'video' | 'screenshot';

/** The artifact kinds that are review media (a recorded demo of the app). */
export type MediaArtifactKind = Extract<ArtifactKind, 'video' | 'screenshot'>;

/**
 * A single media artifact as returned by `GET /api/runs/:id/media`. `url` is the
 * path to stream the file's bytes (`GET /api/runs/:id/media/:artifactId`).
 */
export interface RunMediaItem {
  id: string;
  kind: MediaArtifactKind;
  /** Base name of the file on disk (used for display + download name). */
  filename: string;
  /** Relative API path that streams the file's bytes. */
  url: string;
  /** Arbitrary structured metadata captured by the recorder (size, dims, …). */
  meta: Record<string, unknown>;
  createdAt: string;
}
