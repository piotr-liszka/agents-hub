import type {
  AgentEvent,
  AgentErrorScope,
  AgentEventBase,
  AgentKind,
} from '@agents-hub/shared';
import type { AgentParser } from './adapter';
import { JsonLineSplitter } from './json-line-splitter';

/**
 * Shared machinery for the per-CLI parsers:
 *  - monotonic `seq` per run
 *  - line splitting for stdout
 *  - JSON parse with `raw` fallback (never throws)
 *  - stderr auth/rate-limit classification
 *  - terminal `run_result` synthesis on exit
 *
 * Concrete adapters subclass this and implement {@link handleLine} to map one
 * parsed JSON object into zero or more normalized events via the `emit*`
 * helpers. They may override {@link handleNonJsonLine} to tolerate the
 * occasional non-JSON stdout line (e.g. gemini's "Loaded cached credentials.").
 */
export abstract class BaseParser implements AgentParser {
  protected seq = 0;
  protected readonly splitter = new JsonLineSplitter();
  /** Set true once a real terminal result line has been observed. */
  protected sawResult = false;
  /** Latest session id observed, used to enrich a synthesized result. */
  protected sessionId?: string;
  /** Accumulated assistant text, used as finalText fallback on synthesis. */
  protected lastAssistantText = '';
  /** Start time, for synthesizing durationMs. */
  protected readonly startedAt = Date.now();

  constructor(
    protected readonly runId: string,
    protected readonly cli: AgentKind,
  ) {}

  push(chunk: Buffer): AgentEvent[] {
    const out: AgentEvent[] = [];
    for (const line of this.splitter.push(chunk)) {
      out.push(...this.consumeLine(line));
    }
    return out;
  }

  flush(): AgentEvent[] {
    const tail = this.splitter.flush();
    if (tail == null) {
      return [];
    }
    return this.consumeLine(tail);
  }

  onStderr(chunk: Buffer): AgentEvent[] {
    const text = chunk.toString('utf8');
    const out: AgentEvent[] = [];
    for (const rawLine of text.split('\n')) {
      const line = rawLine.replace(/\r$/, '');
      if (line.length === 0) {
        continue;
      }
      const classified = this.classifyStderr(line);
      if (classified) {
        out.push(classified);
      }
      // Always keep the raw stderr line for debugging.
      out.push(this.event<'raw'>({ kind: 'raw', channel: 'stderr', line }));
    }
    return out;
  }

  onExit(code: number | null, signal: string | null): AgentEvent[] {
    if (this.sawResult) {
      return [];
    }
    // The CLI never produced a terminal result — synthesize one so callers
    // always get exactly one run_result per run.
    const cancelled = signal === 'SIGINT' || signal === 'SIGTERM' || signal === 'SIGKILL';
    const isError = !cancelled && code !== 0;
    return [
      this.event<'run_result'>({
        kind: 'run_result',
        status: cancelled ? 'cancelled' : isError ? 'error' : 'success',
        isError,
        finalText: this.lastAssistantText || undefined,
        durationMs: Date.now() - this.startedAt,
        sessionId: this.sessionId,
      }),
    ];
  }

  // --- helpers for subclasses --------------------------------------------

  /** Build a fully-stamped event, incrementing seq. */
  protected event<K extends AgentEvent['kind']>(
    payload: Omit<Extract<AgentEvent, { kind: K }>, keyof AgentEventBase>,
  ): Extract<AgentEvent, { kind: K }> {
    const base: AgentEventBase = {
      runId: this.runId,
      cli: this.cli,
      ts: Date.now(),
      seq: this.seq++,
    };
    return { ...base, ...payload } as Extract<AgentEvent, { kind: K }>;
  }

  protected errorEvent(
    scope: AgentErrorScope,
    message: string,
    recoverable: boolean,
  ): AgentEvent {
    return this.event<'error'>({ kind: 'error', scope, message, recoverable });
  }

  /**
   * Public entry point for the supervisor to stamp an out-of-band error event
   * (e.g. an async spawn failure) using THIS parser's seq counter, keeping all
   * of a run's events on a single monotonic seq sequence.
   */
  error(scope: AgentErrorScope, message: string, recoverable: boolean): AgentEvent {
    return this.errorEvent(scope, message, recoverable);
  }

  /**
   * Stamp a synthesized terminal `run_result` (status 'error') with this
   * parser's seq. Used for spawn-failure paths where the CLI never ran.
   */
  errorResult(): AgentEvent {
    this.sawResult = true;
    return this.event<'run_result'>({
      kind: 'run_result',
      status: 'error',
      isError: true,
      durationMs: Date.now() - this.startedAt,
    });
  }

  /** Parse + dispatch a single stdout line, never throwing. */
  private consumeLine(line: string): AgentEvent[] {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      return this.handleNonJsonLine(line);
    }
    try {
      return this.handleLine(parsed as Record<string, unknown>);
    } catch (err) {
      // A bug in mapping must never crash the run; surface as parse error + raw.
      return [
        this.errorEvent('parse', `parser error: ${(err as Error).message}`, true),
        this.event<'raw'>({ kind: 'raw', channel: 'stdout', line }),
      ];
    }
  }

  /**
   * Default handling for stdout lines that are not JSON: emit a raw event.
   * Subclasses may override to silently tolerate known noise lines.
   */
  protected handleNonJsonLine(line: string): AgentEvent[] {
    return [this.event<'raw'>({ kind: 'raw', channel: 'stdout', line })];
  }

  /**
   * Classify a stderr line into an error event, or return null when it is not
   * a recognized error. Shared across adapters; adapters may extend.
   */
  protected classifyStderr(line: string): AgentEvent | null {
    const l = line.toLowerCase();
    if (
      l.includes('authentication required') ||
      l.includes('not authenticated') ||
      l.includes('please log in') ||
      l.includes('please login') ||
      l.includes('unauthorized') ||
      l.includes('invalid api key') ||
      l.includes('login required')
    ) {
      return this.errorEvent('auth', line, false);
    }
    if (
      l.includes('rate limit') ||
      l.includes('rate-limit') ||
      l.includes('429') ||
      l.includes('too many requests') ||
      l.includes('overloaded')
    ) {
      return this.errorEvent('rate_limit', line, true);
    }
    return null;
  }

  /** Map one parsed JSON object into normalized events. */
  protected abstract handleLine(obj: Record<string, unknown>): AgentEvent[];
}
