import type { AgentEvent, RunMode, RunPhase, RunStatus } from '@agents-hub/shared';

/**
 * Core run response contracts shared across web features.
 *
 * The full run shape (`Run`), the aggregate stats (`StatsDto`) and the
 * runs-specific request/response shapes (launch, list, diff, event records)
 * all live in this util layer so feature libs (dashboard, …) and the shared
 * `RunsService` can use them without depending on each other.
 */

export interface RunIsolation {
  strategy: string;
  worktreePath: string;
  branch: string;
  baseSha: string;
}

export interface RunCost {
  usd?: number;
  inputTokens?: number;
  outputTokens?: number;
}

/** A single agent run, as returned by the REST API. */
export interface Run {
  id: string;
  createdAt: string;
  updatedAt: string;
  projectId: string;
  backendId: string;
  status: RunStatus;
  trigger: string;
  /** Run structure: a single invocation, or a plan→approve→implement run. */
  mode: RunMode;
  /** Which phase a two-step run is in / last ran (null for single runs). */
  phase: RunPhase | null;
  /** Spec produced by the plan phase, shown at the plan-approval gate. */
  spec: string | null;
  prompt: string;
  model: string | null;
  permissionMode: string | null;
  sessionId: string | null;
  isolation: RunIsolation | null;
  cost: RunCost | null;
  summary: string | null;
  error: string | null;
  startedAt: string | null;
  endedAt: string | null;
}

/** Aggregate stats from `GET /api/stats`. */
export interface StatsDto {
  totalRuns: number;
  byStatus: Record<RunStatus, number>;
  totalCostUsd: number;
  last7dRuns: number;
  costByBackendKind: Record<string, number>;
  avgDurationMs: number | null;
}

/** All run statuses in display order (used for filters / stats breakdown). */
export const ALL_STATUSES: readonly RunStatus[] = [
  'queued',
  'running',
  'awaiting_plan_approval',
  'awaiting_review',
  'succeeded',
  'failed',
  'cancelled',
  'rejected',
];

/** A persisted run event record; `payload` is the full AgentEvent. */
export interface RunEventRecord {
  id: string;
  runId: string;
  seq: number;
  ts: number;
  type: string;
  payload: AgentEvent;
}

/** Diff artifact for a finished run. */
export interface RunDiff {
  patch: string;
  filesChanged?: number;
  insertions?: number;
  deletions?: number;
  branch?: string;
  baseSha?: string;
}

/** A run as it appears in the paginated list — full Run plus joined labels. */
export interface RunListItem extends Run {
  projectName: string | null;
  backendKind: string | null;
}

/** Response shape of `GET /api/runs` — paginated list. */
export interface RunListResponse {
  items: RunListItem[];
  total: number;
}

/** Filter / pagination params for `GET /api/runs`. */
export interface RunListQuery {
  status?: RunStatus;
  projectId?: string;
  backendId?: string;
  limit?: number;
  offset?: number;
}

/** Body for `POST /api/runs`. */
export interface LaunchRunRequest {
  projectId: string;
  backendId: string;
  prompt: string;
  /** `'two_step'` runs plan→approve→implement; omitted/`'single'` is one-shot. */
  mode?: RunMode;
  model?: string;
  permissionMode?: string;
  permissionProfileId?: string;
}

/** Terminal statuses — a run in one of these will never change again. */
export const TERMINAL_STATUSES: ReadonlySet<RunStatus> = new Set<RunStatus>([
  'succeeded',
  'failed',
  'cancelled',
  'rejected',
]);
