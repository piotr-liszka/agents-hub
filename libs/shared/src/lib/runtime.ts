/**
 * Platform-agnostic backend/runtime value-types.
 *
 * Canonical home for backend capability + project-detection shapes consumed by
 * both the server (entity column types) and the web app. MUST NOT import
 * typeorm or nestjs.
 */

/** Capabilities a given CLI adapter exposes (best-effort, per CLI). */
export interface BackendCapabilities {
  streaming: boolean;
  toolDetail: boolean;
  livePermission: boolean;
  cost: boolean;
  resume: boolean;
  sessionInjection: boolean;
}

/** Autodetected project metadata, populated on registration. */
export interface ProjectDetected {
  packageManager?: string;
  isNx?: boolean;
  frameworks?: string[];
  testCmd?: string;
  buildCmd?: string;
  lintCmd?: string;
  /**
   * Best-effort guess of the command that starts the app's dev server (e.g.
   * `pnpm run dev`), used to prefill {@link ProjectPreview.cmd}. Undefined when
   * no obvious dev/start/serve script was found.
   */
  devCmd?: string;
}

/**
 * Per-project recipe for recording a review demo. When set, the daemon boots
 * the app from the run's worktree, waits for `url` to respond, records a short
 * video + screenshots, then tears the server down. Configured per project (the
 * daemon cannot guess how to start arbitrary apps).
 */
export interface ProjectPreview {
  /** Shell command that starts the app, run with the worktree as its cwd. */
  cmd: string;
  /** URL the recorder navigates to (and polls for readiness), e.g. http://localhost:4200. */
  url: string;
  /** Max ms to wait for `url` to respond before giving up. Default 60000. */
  readyTimeoutMs?: number;
}
