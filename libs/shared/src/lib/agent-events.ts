import type { AgentKind } from './agent-kind';

/**
 * Normalized, CLI-agnostic event model.
 *
 * Every backend adapter (claude / gemini / cursor-agent) maps its own
 * stream-json output into this discriminated union so the rest of the
 * system (api, web) never has to know vendor-specific shapes.
 *
 * NOTE: this module lives in `@agents-hub/shared` on purpose — the web app
 * consumes these types too. It MUST NOT import typeorm or nestjs.
 */

/** Fields present on every normalized event. */
export interface AgentEventBase {
  /** The run these events belong to (caller-supplied id). */
  runId: string;
  /** Which CLI produced the event. */
  cli: AgentKind;
  /** Wall-clock timestamp (ms since epoch) when the adapter emitted it. */
  ts: number;
  /** Monotonically increasing sequence number, per run, starting at 0. */
  seq: number;
}

/** The run process has started; first event a parser emits when it sees init. */
export interface RunStartedEvent extends AgentEventBase {
  kind: 'run_started';
  /** Session id reported by the CLI (used for resume), if any. */
  sessionId?: string;
  /** Model the CLI actually selected. */
  model?: string;
  /** Working directory the CLI reports. */
  cwd?: string;
  /** Tool names the CLI advertises as available. */
  availableTools?: string[];
}

/** A partial chunk of assistant text (only when partial streaming is enabled). */
export interface AssistantDeltaEvent extends AgentEventBase {
  kind: 'assistant_delta';
  text: string;
}

/** A complete assistant message (a full turn of model output). */
export interface AssistantMessageEvent extends AgentEventBase {
  kind: 'assistant_message';
  text: string;
  /** Why the model stopped, if reported (e.g. end_turn, tool_use). */
  stopReason?: string;
}

/** The model requested a tool invocation. */
export interface ToolBeginEvent extends AgentEventBase {
  kind: 'tool_begin';
  /** Provider tool-call id, when available, for correlating with tool_result. */
  toolId?: string;
  name: string;
  /** The tool input arguments, as reported by the CLI. */
  input?: unknown;
}

/** A tool finished and produced output. */
export interface ToolResultEvent extends AgentEventBase {
  kind: 'tool_result';
  toolId?: string;
  name?: string;
  /** The tool output, as reported by the CLI. */
  output?: unknown;
  /** True when the tool itself reported an error. */
  isError?: boolean;
}

/** A live permission prompt / its resolution surfaced by the CLI. */
export interface PermissionRequestEvent extends AgentEventBase {
  kind: 'permission_request';
  toolName?: string;
  /** Resolution, when the CLI reports one (e.g. allow / deny / ask). */
  outcome?: string;
}

/** Token / cost accounting. May be emitted multiple times; treat as cumulative-or-final per CLI. */
export interface UsageEvent extends AgentEventBase {
  kind: 'usage';
  inputTokens?: number;
  outputTokens?: number;
  /** Cost in USD; only some CLIs report it (claude does, gemini does not). */
  costUsd?: number;
}

/** Categories of failure surfaced as `error` events. */
export type AgentErrorScope =
  | 'spawn'
  | 'auth'
  | 'rate_limit'
  | 'parse'
  | 'process'
  | 'cli';

/** A non-fatal-or-fatal error. `recoverable` hints whether the run can continue. */
export interface ErrorEvent extends AgentEventBase {
  kind: 'error';
  scope: AgentErrorScope;
  message: string;
  recoverable: boolean;
}

/** Terminal outcome of a run. Exactly one is emitted per run (synthesized if needed). */
export interface RunResultEvent extends AgentEventBase {
  kind: 'run_result';
  status: 'success' | 'error' | 'cancelled';
  isError: boolean;
  /** The final assistant text, when the CLI reports a result string. */
  finalText?: string;
  durationMs?: number;
  numTurns?: number;
  costUsd?: number;
  sessionId?: string;
}

/** An unparsed raw stdout/stderr line, for debugging and lossless passthrough. */
export interface RawEvent extends AgentEventBase {
  kind: 'raw';
  channel: 'stdout' | 'stderr';
  line: string;
}

/** The full normalized event union. Discriminate on `kind`. */
export type AgentEvent =
  | RunStartedEvent
  | AssistantDeltaEvent
  | AssistantMessageEvent
  | ToolBeginEvent
  | ToolResultEvent
  | PermissionRequestEvent
  | UsageEvent
  | ErrorEvent
  | RunResultEvent
  | RawEvent;

/** Convenience alias for the `kind` discriminant of {@link AgentEvent}. */
export type AgentEventKind = AgentEvent['kind'];

/**
 * Plain summary of a finished run, returned by ProcessManager.start().
 * Mirrors the terminal {@link RunResultEvent} without the envelope fields.
 */
export interface RunResult {
  runId: string;
  status: 'success' | 'error' | 'cancelled';
  isError: boolean;
  finalText?: string;
  durationMs?: number;
  numTurns?: number;
  costUsd?: number;
  sessionId?: string;
}
