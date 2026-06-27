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
import { asBoolean, asNumber, asRecord, asString } from './coerce';

/**
 * Parser for `cursor-agent -p --output-format stream-json --stream-partial-output`.
 *
 * cursor-agent's stream-json schema is less documented and may evolve, so this
 * parser is intentionally defensive: it maps the common `type`s (init /
 * message / delta / result / tool*) and passes anything unknown through as a
 * `raw` event rather than guessing.
 *
 * cursor headless may emit "Authentication required" (stdout or stderr) — this
 * is mapped to an `auth` error event, never crashes.
 */
class CursorParser extends BaseParser {
  constructor(runId: string) {
    super(runId, 'cursor-agent');
  }

  protected override handleNonJsonLine(line: string): AgentEvent[] {
    const classified = this.classifyStderr(line);
    if (classified) {
      return [classified, this.event<'raw'>({ kind: 'raw', channel: 'stdout', line })];
    }
    return super.handleNonJsonLine(line);
  }

  protected handleLine(obj: Record<string, unknown>): AgentEvent[] {
    // cursor uses `type`; tolerate a couple of common aliases.
    const type = asString(obj['type']) ?? asString(obj['event']);
    switch (type) {
      case 'init':
      case 'system':
        return this.handleInit(obj);
      case 'message':
      case 'assistant':
        return this.handleMessage(obj, false);
      case 'delta':
      case 'assistant_delta':
      case 'stream':
        return this.handleMessage(obj, true);
      case 'tool_call':
      case 'tool_use':
      case 'tool_begin':
        return this.handleToolBegin(obj);
      case 'tool_result':
        return this.handleToolResult(obj);
      case 'error':
        return [
          this.errorEvent(
            'cli',
            asString(obj['message']) ?? asString(obj['error']) ?? 'cursor error',
            false,
          ),
        ];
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
    const sessionId =
      asString(obj['session_id']) ?? asString(obj['sessionId']) ?? asString(obj['id']);
    if (sessionId) {
      this.sessionId = sessionId;
    }
    return [
      this.event<'run_started'>({
        kind: 'run_started',
        sessionId,
        model: asString(obj['model']),
        cwd: asString(obj['cwd']) ?? asString(obj['workspace']),
      }),
    ];
  }

  private handleMessage(obj: Record<string, unknown>, isDelta: boolean): AgentEvent[] {
    const role = asString(obj['role']);
    if (role && role !== 'assistant' && role !== 'model') {
      return [];
    }
    const text = this.extractText(obj);
    if (!text) {
      return [];
    }
    const delta = isDelta || obj['delta'] === true || obj['partial'] === true;
    if (delta) {
      this.lastAssistantText += text;
      return [this.event<'assistant_delta'>({ kind: 'assistant_delta', text })];
    }
    this.lastAssistantText = text;
    return [this.event<'assistant_message'>({ kind: 'assistant_message', text })];
  }

  private extractText(obj: Record<string, unknown>): string | undefined {
    const direct = asString(obj['text']) ?? asString(obj['content']) ?? asString(obj['message']);
    if (direct) {
      return direct;
    }
    const content = obj['content'] ?? obj['message'];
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

  private handleToolBegin(obj: Record<string, unknown>): AgentEvent[] {
    return [
      this.event<'tool_begin'>({
        kind: 'tool_begin',
        toolId: asString(obj['tool_use_id']) ?? asString(obj['id']),
        name: asString(obj['name']) ?? asString(obj['tool']) ?? 'unknown',
        input: obj['input'] ?? obj['args'] ?? obj['arguments'],
      }),
    ];
  }

  private handleToolResult(obj: Record<string, unknown>): AgentEvent[] {
    return [
      this.event<'tool_result'>({
        kind: 'tool_result',
        toolId: asString(obj['tool_use_id']) ?? asString(obj['id']),
        name: asString(obj['name']) ?? asString(obj['tool']),
        output: obj['output'] ?? obj['result'] ?? obj['content'],
        isError: asBoolean(obj['is_error']) ?? asBoolean(obj['isError']) ?? false,
      }),
    ];
  }

  private handleResult(obj: Record<string, unknown>): AgentEvent[] {
    this.sawResult = true;
    const sessionId = asString(obj['session_id']) ?? asString(obj['sessionId']);
    if (sessionId) {
      this.sessionId = sessionId;
    }
    const status = asString(obj['status']) ?? asString(obj['subtype']);
    // Prefer the explicit is_error flag; otherwise infer from an explicit
    // FAILURE set. cursor's status vocabulary is under-documented and may
    // evolve, so unknown/other terminal statuses are treated as success rather
    // than wrongly marking the run failed.
    const FAILURE_STATUSES = ['error', 'failed', 'cancelled', 'aborted'];
    const isError =
      asBoolean(obj['is_error']) ??
      asBoolean(obj['isError']) ??
      (status != null && FAILURE_STATUSES.includes(status.toLowerCase()));
    const costUsd = asNumber(obj['total_cost_usd']) ?? asNumber(obj['cost_usd']);
    const stats = asRecord(obj['stats']) ?? asRecord(obj['usage']) ?? {};
    const out: AgentEvent[] = [];
    const inputTokens = asNumber(stats['input_tokens']);
    const outputTokens = asNumber(stats['output_tokens']);
    if (inputTokens != null || outputTokens != null || costUsd != null) {
      out.push(this.event<'usage'>({ kind: 'usage', inputTokens, outputTokens, costUsd }));
    }
    out.push(
      this.event<'run_result'>({
        kind: 'run_result',
        status: isError ? 'error' : 'success',
        isError,
        finalText: asString(obj['result']) ?? (this.lastAssistantText || undefined),
        durationMs: asNumber(obj['duration_ms']) ?? asNumber(stats['duration_ms']),
        numTurns: asNumber(obj['num_turns']),
        costUsd,
        sessionId,
      }),
    );
    return out;
  }
}

/** Adapter driving the `cursor-agent` CLI. */
export class CursorAdapter implements AgentAdapter {
  readonly kind = 'cursor-agent' as const;
  readonly capabilities: AgentCapabilities = {
    streaming: true,
    toolDetail: true,
    livePermission: false,
    cost: false,
    resume: false,
    sessionInjection: false,
  };

  buildSpawn(req: RunRequest): SpawnSpec {
    const args = ['-p', '--output-format', 'stream-json', '--stream-partial-output'];
    if (req.model) {
      args.push('--model', req.model);
    }
    // cursor-agent uses --workspace rather than relying solely on cwd.
    args.push('--workspace', req.cwd);
    // NOTE: `permissionMode` is NOT enforced for cursor — cursor-agent has no
    // CLI flag to set a permission/approval mode, so the run's permissionMode
    // is intentionally not passed through here.
    // cursor-agent also has no clean allow/deny tool-list flag, so `allowTools`/
    // `denyTools` from the run's permission profile are intentionally ignored
    // here (tool policy is enforced only on backends that support it).
    if (req.extraArgs?.length) {
      args.push(...req.extraArgs);
    }
    // End-of-options guard: keeps an untrusted prompt that starts with `-`/`--`
    // a positional rather than a parsed flag.
    args.push('--', req.prompt);
    return {
      cmd: req.binPath,
      args,
      cwd: req.cwd,
      env: childEnv(req.env),
    };
  }

  createParser(runId: string): AgentParser {
    return new CursorParser(runId);
  }
}
