import type { AgentEvent } from '@agents-hub/shared';
import type {
  AgentAdapter,
  AgentCapabilities,
  AgentParser,
  RunRequest,
  SpawnSpec,
} from './adapter';
import { BaseParser } from './base-parser';
import { childEnv } from './child-env';
import { asNumber, asRecord, asString } from './coerce';

/**
 * Parser for `gemini "<prompt>" -o stream-json`.
 *
 * One JSON object per line (`type` field):
 *  - init:    { session_id, model }
 *  - message: { role, content/text, delta?: true }
 *  - result:  { status, stats: { total_tokens, input_tokens, output_tokens,
 *               duration_ms, tool_calls } }
 *
 * Notes:
 *  - NO usd cost is reported.
 *  - stdout may contain a non-JSON noise line "Loaded cached credentials." —
 *    tolerated silently.
 */
class GeminiParser extends BaseParser {
  constructor(runId: string) {
    super(runId, 'gemini');
  }

  protected override handleNonJsonLine(line: string): AgentEvent[] {
    // Known credential noise gemini prints to stdout: swallow it.
    if (line.trim() === 'Loaded cached credentials.') {
      return [];
    }
    return super.handleNonJsonLine(line);
  }

  protected handleLine(obj: Record<string, unknown>): AgentEvent[] {
    const type = obj['type'];
    switch (type) {
      case 'init':
        return this.handleInit(obj);
      case 'message':
        return this.handleMessage(obj);
      case 'result':
        return this.handleResult(obj);
      default:
        return [
          this.event<'raw'>({
            kind: 'raw',
            channel: 'stdout',
            line: JSON.stringify(obj),
          }),
        ];
    }
  }

  private handleInit(obj: Record<string, unknown>): AgentEvent[] {
    const sessionId = asString(obj['session_id']);
    if (sessionId) {
      this.sessionId = sessionId;
    }
    return [
      this.event<'run_started'>({
        kind: 'run_started',
        sessionId,
        model: asString(obj['model']),
      }),
    ];
  }

  private handleMessage(obj: Record<string, unknown>): AgentEvent[] {
    const role = asString(obj['role']);
    // Only surface assistant/model output as assistant text.
    if (role && role !== 'assistant' && role !== 'model') {
      return [];
    }
    const text = this.extractText(obj);
    if (!text) {
      return [];
    }
    if (obj['delta'] === true) {
      // Accumulate deltas so finalText is populated even if gemini never
      // sends a consolidated non-delta assistant message.
      this.lastAssistantText += text;
      return [this.event<'assistant_delta'>({ kind: 'assistant_delta', text })];
    }
    this.lastAssistantText = text;
    return [this.event<'assistant_message'>({ kind: 'assistant_message', text })];
  }

  /** Pull text from the various shapes gemini may use (`text` or `content`). */
  private extractText(obj: Record<string, unknown>): string | undefined {
    const direct = asString(obj['text']) ?? asString(obj['content']);
    if (direct) {
      return direct;
    }
    const content = obj['content'];
    if (Array.isArray(content)) {
      let acc = '';
      for (const partRaw of content) {
        const part = asRecord(partRaw);
        acc += (part && asString(part['text'])) ?? '';
      }
      return acc || undefined;
    }
    return undefined;
  }

  private handleResult(obj: Record<string, unknown>): AgentEvent[] {
    this.sawResult = true;
    const status = asString(obj['status']);
    const isError = status != null && status !== 'success' && status !== 'completed';
    const stats = asRecord(obj['stats']) ?? {};
    const out: AgentEvent[] = [];
    const inputTokens = asNumber(stats['input_tokens']);
    const outputTokens = asNumber(stats['output_tokens']);
    if (inputTokens != null || outputTokens != null) {
      out.push(this.event<'usage'>({ kind: 'usage', inputTokens, outputTokens }));
    }
    out.push(
      this.event<'run_result'>({
        kind: 'run_result',
        status: isError ? 'error' : 'success',
        isError,
        finalText: this.lastAssistantText || undefined,
        durationMs: asNumber(stats['duration_ms']),
        numTurns: asNumber(stats['tool_calls']),
        sessionId: this.sessionId,
      }),
    );
    return out;
  }
}

/** Adapter driving the `gemini` CLI. */
export class GeminiAdapter implements AgentAdapter {
  readonly kind = 'gemini' as const;
  readonly capabilities: AgentCapabilities = {
    streaming: true,
    toolDetail: false,
    livePermission: false,
    cost: false,
    resume: false,
    sessionInjection: false,
  };

  buildSpawn(req: RunRequest): SpawnSpec {
    const args = ['-o', 'stream-json'];
    if (req.model) {
      args.push('--model', req.model);
    }
    if (req.permissionMode) {
      // Maps to gemini's approval-mode (default|auto_edit|yolo). We never pass
      // auto_edit/yolo ourselves; callers are responsible for safe values.
      args.push('--approval-mode', req.permissionMode);
    }
    // Best-effort tool allow-list: gemini exposes `--allowed-tools` (an array of
    // tools allowed to run without confirmation). It has NO deny equivalent, so
    // `denyTools` is silently ignored for gemini.
    // VERIFIED present via `gemini --help` (flag type [array]); safe to pass.
    if (req.allowTools?.length) {
      args.push('--allowed-tools', req.allowTools.join(','));
    }
    if (req.extraArgs?.length) {
      args.push(...req.extraArgs);
    }
    // Prompt is positional for gemini; place it after `--` so an untrusted
    // prompt beginning with `-`/`--` can't be parsed as a flag (it would
    // otherwise be the leading token and shadow real options).
    args.push('--', req.prompt);
    return {
      cmd: req.binPath,
      args,
      cwd: req.cwd,
      env: childEnv(req.env),
    };
  }

  createParser(runId: string): AgentParser {
    return new GeminiParser(runId);
  }
}
