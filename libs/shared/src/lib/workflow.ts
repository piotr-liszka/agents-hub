/**
 * Platform-agnostic workflow value-types.
 *
 * Canonical home for the workflow unions/interfaces consumed by both the
 * server (entity column types) and the web app. MUST NOT import typeorm or
 * nestjs.
 */

/**
 * The kind of orchestration a workflow performs:
 *  - sequential: ordered steps sharing ONE worktree, each step's output fed to
 *                the next; the final shared diff is offered for review.
 *  - fan_out:    N parallel implementation runs (each its own worktree) + a
 *                judge step that picks the winner; the winner is offered for
 *                review and the losers are torn down.
 *  - cross_repo: the same prompt applied across many target repos in parallel;
 *                each repo's run is reviewed individually via the runs flow.
 */
export type WorkflowKind = 'sequential' | 'fan_out' | 'cross_repo';

/** One ordered step of a sequential workflow. */
export interface SequentialStepConfig {
  /** Stable key used for templating + dependency references (e.g. 'plan'). */
  key: string;
  /** Human-friendly label for the UI. */
  label?: string;
  /** Backend override; falls back to the workflow's defaultBackendId. */
  backendId?: string;
  /** Permission profile applied to this step's run. */
  permissionProfileId?: string;
  /** Prompt template rendered with the accumulated workflow context. */
  promptTemplate: string;
}

/** config for a 'sequential' workflow. */
export interface SequentialConfig {
  steps: SequentialStepConfig[];
}

/** config for a 'fan_out' workflow. */
export interface FanOutConfig {
  /** Number of parallel implementation candidates to spawn. */
  n: number;
  /** Backend override for the implementation runs. */
  backendId?: string;
  /** Permission profile for the implementation runs. */
  permissionProfileId?: string;
  /** Prompt template each candidate implementation receives. */
  implementPromptTemplate: string;
  /** The judge step that picks a winning candidate. */
  judge: {
    /** Backend override for the judge run. */
    backendId?: string;
    /** Prompt template for the judge; receives `{{candidates}}`. */
    promptTemplate: string;
  };
}

/** Which projects a cross_repo workflow targets. */
export interface CrossRepoTargeting {
  /** Match projects that carry this tag. */
  tag?: string;
  /** Explicit project ids to target. */
  projectIds?: string[];
}

/** config for a 'cross_repo' workflow. */
export interface CrossRepoConfig {
  /** Backend override for the per-repo runs. */
  backendId?: string;
  /** Permission profile for the per-repo runs. */
  permissionProfileId?: string;
  /** Prompt template applied to every targeted repo. */
  promptTemplate: string;
  /** How to resolve the set of target projects. */
  targeting: CrossRepoTargeting;
}

/** The union of per-kind config shapes stored in `config`. */
export type WorkflowConfig = SequentialConfig | FanOutConfig | CrossRepoConfig;

/**
 * Lifecycle of a workflow run:
 *  - running:         steps are executing.
 *  - awaiting_review: finished with a shared/winner worktree pending review
 *                     (sequential / fan_out only).
 *  - succeeded:       finished cleanly (empty diff, or after approve, or all
 *                     cross_repo children ok).
 *  - failed:          a step failed.
 *  - cancelled:       the user cancelled (or rejected) the workflow run.
 */
export type WorkflowRunStatus =
  | 'running'
  | 'awaiting_review'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

/** The launch input for a workflow run. */
export interface WorkflowRunInput {
  /** Free-text prompt threaded into `{{input.prompt}}`. */
  prompt?: string;
  /** The project the workflow operates on (required for sequential/fan_out). */
  projectId?: string;
}

/** Per-step accumulated outcome stored in the workflow context. */
export interface WorkflowContextStep {
  /** The Run id that produced this step's output. */
  runId?: string;
  /** Short summary captured from the run (final assistant text). */
  summary?: string;
  /** The run's final assistant text (alias of summary, kept for templating). */
  lastText?: string;
  /** Diff stats produced by this step, if a worktree was involved. */
  diffStats?: { filesChanged: number; insertions: number; deletions: number };
}

/** Accumulated context threaded through templating + later steps. */
export interface WorkflowContext {
  steps: Record<string, WorkflowContextStep>;
}

/** The worktree offered for workflow-level review (sequential/fan_out). */
export interface WorkflowReviewWorktree {
  path: string;
  branch: string;
  baseSha: string;
  /** The project the worktree's branch should merge back into. */
  projectId: string;
}

/**
 * Lifecycle of an individual workflow step:
 *  - pending:   created, not yet started.
 *  - running:   its underlying Run is live.
 *  - succeeded: its Run finished successfully.
 *  - failed:    its Run errored.
 *  - skipped:   not executed (e.g. a later sequential step after a failure).
 */
export type WorkflowStepStatus =
  | 'pending'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'skipped';

/** Outcome payload captured from a finished step. */
export interface WorkflowStepResult {
  summary?: string;
  lastText?: string;
  diffStats?: { filesChanged: number; insertions: number; deletions: number };
  /** For fan_out candidates: the worktree this candidate produced. */
  worktree?: { path: string; branch: string; baseSha: string; projectId: string };
}
