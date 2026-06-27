/**
 * Platform-agnostic settings value-types.
 *
 * Canonical home for the settings unions/interfaces consumed by both the
 * server (entity column types) and the web app. MUST NOT import typeorm or
 * nestjs. NOTE: the runtime defaults (DEFAULT_MERGE_GATE, DEFAULT_DENY_GLOBS,
 * GUEST_SETTINGS_ID) intentionally stay in server-database — they are values,
 * not types.
 */

/** Where a run executes: a git worktree on the host, or a Docker container. */
export type IsolationMode = 'worktree' | 'docker';

/**
 * Merge gate config evaluated before a reviewed run is merged on approve.
 *  - `denyGlobs`: changed files matching any of these block the merge.
 *  - `maxFiles` / `maxInsertions`: size caps; exceeded → blocked.
 *  - `runTests` + `testCommand`: when true, run the command in the worktree and
 *    block on a non-zero exit. Falls back to the project's detected test cmd.
 */
export interface MergeGate {
  runTests: boolean;
  testCommand?: string;
  denyGlobs: string[];
  maxFiles?: number;
  maxInsertions?: number;
}
