export * from './lib/agent-kind';
export * from './lib/agent-events';
export * from './lib/run';
export * from './lib/workflow';
export * from './lib/schedule';
export * from './lib/settings';
export * from './lib/runtime';
export * from './lib/events';

import type { AgentKind } from './lib/agent-kind';
import type { BackendCapabilities, ProjectDetected, ProjectPreview } from './lib/runtime';
import type { IsolationMode, MergeGate } from './lib/settings';

/** Response of `GET /api/health`. */
export interface HealthResponse {
  status: 'ok';
  version: string;
  uptimeSec: number;
  /** Number of configured agent backends. */
  backends: number;
  /** Number of registered projects. */
  projects: number;
}

/**
 * The settings row returned by `GET /api/settings` (the `Settings` entity
 * serialized to JSON; `Date` columns come back as ISO strings).
 */
export interface SettingsDto {
  id: string;
  defaultBackendId: string | null;
  worktreesRoot: string;
  runsRoot: string;
  projectRoots: string[];
  defaultPermissionProfile: string;
  /** Backend for the plan + spec step (null → defaultBackendId). */
  planBackendId: string | null;
  /** Model for the plan + spec step (null → the backend's defaultModel). */
  planModel: string | null;
  /** Permission profile applied to the plan + spec step. */
  planPermissionProfile: string;
  /** Backend for the implement + test step (null → defaultBackendId). */
  implementBackendId: string | null;
  /** Model for the implement + test step (null → the backend's defaultModel). */
  implementModel: string | null;
  /** Permission profile applied to the implement + test step. */
  implementPermissionProfile: string;
  concurrencyLimit: number;
  theme: string;
  /** Max wall-clock seconds before a run is force-cancelled. */
  maxWallClockSec: number;
  /** Max cumulative USD cost before a run is cancelled. */
  maxCostUsd: number;
  /** Merge gate evaluated on approve before merging the worktree. */
  mergeGate: MergeGate;
  /** Where runs execute by default: host git worktree, or Docker container. */
  isolationMode: IsolationMode;
  createdAt: string;
  updatedAt: string;
}

/**
 * An agent backend as returned by `GET /api/backends` (the `AgentBackend`
 * entity serialized to JSON).
 */
export interface AgentBackendDto {
  id: string;
  kind: AgentKind;
  label: string;
  binPath: string;
  defaultModel: string | null;
  enabled: boolean;
  extraArgs: string[];
  capabilities: BackendCapabilities | null;
  concurrencyLimit: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * A project as returned by `GET /api/projects` (the `Project` entity
 * serialized to JSON; the soft-delete `deletedAt` column is omitted).
 */
export interface ProjectDto {
  id: string;
  name: string;
  absPath: string;
  defaultBranch: string | null;
  tags: string[];
  detected: ProjectDetected;
  /** Recipe for recording review demos, or null when not configured. */
  preview: ProjectPreview | null;
  enabled: boolean;
  lastRunAt: string | null;
  /** When the project was last selected as current (ISO), or null if never. */
  lastOpenedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** True when the repo has a favicon on disk, served by `GET /projects/:id/favicon`. */
  hasFavicon: boolean;
  /**
   * True when the repo has at least one commit. A run can only start once the
   * repo is initialized: worktree creation resolves the base ref via
   * `git rev-parse HEAD`, which fails on an unborn HEAD (no commits). Computed
   * live on read — never persisted — so it reflects the current repo state.
   */
  initialized: boolean;
}

/** A single filesystem entry returned by `GET /api/fs/browse`. */
export interface FsEntry {
  /** Directory base name. */
  name: string;
  /** Absolute path to the entry. */
  absPath: string;
  /** Always a directory — `browse` only lists directories. */
  isDir: boolean;
  /** True when the directory contains a `.git` entry (a git repo). */
  isGitRepo: boolean;
}

/**
 * Response of `GET /api/fs/browse` — one directory level of the local
 * filesystem, used by the project picker to choose a repo directory.
 */
export interface BrowseResponse {
  /** The absolute path that was listed. */
  path: string;
  /** Parent directory, or `null` at the filesystem root. */
  parent: string | null;
  /** Child directories of `path`, sorted by name. */
  entries: FsEntry[];
}

/** Body for `POST /api/projects` — register a local git repo by path. */
export interface RegisterProjectRequest {
  /** Absolute path to an existing git repository. */
  absPath: string;
  /** Display name; defaults to the directory base name. */
  name?: string;
  /** Optional tags. */
  tags?: string[];
}

/**
 * Body for `PATCH /api/projects/:id/preview` — set or clear the project's
 * review-recording config. `null` clears it (recording is then skipped).
 */
export interface UpdateProjectPreviewRequest {
  preview: ProjectPreview | null;
}

/** A skill discovered in a project (`.agents/skills/*` or `skills-lock.json`). */
export interface ProjectSkill {
  name: string;
}

/** A spec/doc markdown discovered in a project's `docs/`/`specs/` directory. */
export interface ProjectSpec {
  name: string;
  /** Status parsed from YAML frontmatter (`status:`), or `null`. */
  status: string | null;
}

/**
 * Response of `GET /api/projects/:id/context` — the skills and specs loaded
 * for a project, read from conventional on-disk locations.
 */
export interface ProjectContext {
  skills: ProjectSkill[];
  specs: ProjectSpec[];
}
