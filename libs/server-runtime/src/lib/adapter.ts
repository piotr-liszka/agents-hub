import type { AgentEvent, AgentErrorScope, AgentKind } from '@agents-hub/shared';

/**
 * Everything needed to launch a single run of a CLI agent.
 * Adapters translate this into a concrete process spawn.
 */
export interface RunRequest {
  /** Caller-supplied unique id; stamped onto every emitted event. */
  runId: string;
  /** The user prompt to hand to the agent. */
  prompt: string;
  /** Working directory the agent should run in (usually a worktree). */
  cwd: string;
  /** Model override; falls back to the CLI default when omitted. */
  model?: string;
  /** Permission mode string; semantics are CLI-specific (mapped per adapter). */
  permissionMode?: string;
  /** Existing session id to resume / inject, when the CLI supports it. */
  sessionId?: string;
  /** Absolute path to the CLI binary (e.g. output of `command -v claude`). */
  binPath: string;
  /**
   * Extra environment variables merged over `process.env` for the spawn. The
   * hub uses this to hand the agent its run context (the `AGENTS_HUB_*` vars:
   * run id, phase, and the relative spec path) — the file-based "talk to the
   * hub" channel. Undefined keeps the parent environment unchanged.
   */
  env?: Record<string, string | undefined>;
  /** Extra raw args appended verbatim to the spawn, for power users. */
  extraArgs?: string[];
  /**
   * Tool allow-list passed through from the run's permission profile. Adapters
   * map this to their CLI's allow flag (claude: `--allowed-tools`). Empty/unset
   * means no explicit allow-list. Best-effort per CLI; ignored where unsupported.
   */
  allowTools?: string[];
  /**
   * Tool deny-list passed through from the run's permission profile. Adapters
   * map this to their CLI's deny flag (claude: `--disallowed-tools`). Empty/unset
   * means no explicit deny-list. Best-effort per CLI; ignored where unsupported.
   */
  denyTools?: string[];
}

/** The concrete spawn parameters an adapter produces from a {@link RunRequest}. */
export interface SpawnSpec {
  cmd: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}

/**
 * Stateful per-run parser. Created once per run via
 * {@link AgentAdapter.createParser}. Holds the line splitter and the
 * monotonically increasing `seq` counter internally.
 */
export interface AgentParser {
  /** Feed a stdout chunk; returns the normalized events it produced. */
  push(chunk: Buffer): AgentEvent[];
  /** Flush any buffered partial stdout line at end-of-stream. */
  flush(): AgentEvent[];
  /** Feed a stderr chunk; returns normalized (usually error/raw) events. */
  onStderr(chunk: Buffer): AgentEvent[];
  /**
   * Called once after the process closes. Synthesizes a terminal
   * `run_result` if the CLI never emitted one.
   */
  onExit(code: number | null, signal: string | null): AgentEvent[];
  /**
   * Stamp an out-of-band error/spawn-failure event with the parser's own
   * monotonic `seq` so synthetic events stay on the SAME seq sequence as parsed
   * stdout events (the single source of truth persisted + deduped on `seq`).
   */
  error(scope: AgentErrorScope, message: string, recoverable: boolean): AgentEvent;
  /**
   * Stamp a synthesized terminal `run_result` with the parser's own monotonic
   * `seq`. Used by the supervisor for spawn-failure paths so the result event's
   * seq stays consistent with the rest of the run's events.
   */
  errorResult(): AgentEvent;
}

/** What a given CLI can do; lets the api/web adapt UI and behavior. */
export interface AgentCapabilities {
  /** Emits incremental assistant text deltas. */
  streaming: boolean;
  /** Reports structured tool begin/result events (vs. text only). */
  toolDetail: boolean;
  /** Surfaces interactive permission prompts as events. */
  livePermission: boolean;
  /** Reports USD cost. */
  cost: boolean;
  /** Supports resuming a previous session. */
  resume: boolean;
  /** Supports injecting a caller-chosen session id. */
  sessionInjection: boolean;
}

/**
 * A backend driver for one CLI. Pure and framework-agnostic: it only knows
 * how to build a spawn and how to parse that CLI's stream-json into the
 * normalized {@link AgentEvent} model.
 */
export interface AgentAdapter {
  readonly kind: AgentKind;
  readonly capabilities: AgentCapabilities;
  /** Build the process spawn parameters for a run. */
  buildSpawn(req: RunRequest): SpawnSpec;
  /** Create a fresh, stateful parser for a run. */
  createParser(runId: string): AgentParser;
}
