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
import { asBoolean, asNumber, asRecord, asString, asStringArray } from './coerce';

/**
 * Parser for `claude -p --output-format stream-json --verbose`.
 *
 * Observed line types (`type` field):
 *  - system/init: { session_id, tools[], model, cwd, permissionMode }
 *  - stream_event: wraps Anthropic deltas (only with --include-partial-messages)
 *  - assistant: { message: { content: [{type:text|tool_use|...}], usage } }
 *  - user: tool_result blocks come back here as message.content
 *  - rate_limit_event: { rate_limit_info: { status } }
 *  - result: { subtype, is_error, result, duration_ms, num_turns,
 *              total_cost_usd, usage, session_id, permission_denials[] }
 */
class ClaudeParser extends BaseParser {
  constructor(runId: string) {
    super(runId, 'claude');
  }

  protected handleLine(obj: Record<string, unknown>): AgentEvent[] {
    const type = obj['type'];
    switch (type) {
      case 'system':
        return this.handleSystem(obj);
      case 'stream_event':
        return this.handleStreamEvent(obj);
      case 'assistant':
        return this.handleAssistant(obj);
      case 'user':
        return this.handleUser(obj);
      case 'rate_limit_event':
        return this.handleRateLimit(obj);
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

  private handleSystem(obj: Record<string, unknown>): AgentEvent[] {
    if (obj['subtype'] !== 'init') {
      return [];
    }
    const sessionId = asString(obj['session_id']);
    if (sessionId) {
      this.sessionId = sessionId;
    }
    return [
      this.event<'run_started'>({
        kind: 'run_started',
        sessionId,
        model: asString(obj['model']),
        cwd: asString(obj['cwd']),
        availableTools: asStringArray(obj['tools']),
      }),
    ];
  }

  private handleStreamEvent(obj: Record<string, unknown>): AgentEvent[] {
    // --include-partial-messages: { event: { type:'content_block_delta',
    //   delta: { type:'text_delta', text } } }
    const ev = asRecord(obj['event']);
    if (!ev) {
      return [];
    }
    if (ev['type'] === 'content_block_delta') {
      const delta = asRecord(ev['delta']);
      const text = delta && asString(delta['text']);
      if (text) {
        return [this.event<'assistant_delta'>({ kind: 'assistant_delta', text })];
      }
    }
    return [];
  }

  private handleAssistant(obj: Record<string, unknown>): AgentEvent[] {
    const msg = asRecord(obj['message']);
    if (!msg) {
      return [];
    }
    const out: AgentEvent[] = [];
    const content = msg['content'];
    let text = '';
    if (Array.isArray(content)) {
      for (const blockRaw of content) {
        const block = asRecord(blockRaw);
        if (!block) {
          continue;
        }
        if (block['type'] === 'text') {
          text += asString(block['text']) ?? '';
        } else if (block['type'] === 'tool_use') {
          out.push(
            this.event<'tool_begin'>({
              kind: 'tool_begin',
              toolId: asString(block['id']),
              name: asString(block['name']) ?? 'unknown',
              input: block['input'],
            }),
          );
        }
      }
    }
    if (text) {
      this.lastAssistantText = text;
      out.push(
        this.event<'assistant_message'>({
          kind: 'assistant_message',
          text,
          stopReason: asString(msg['stop_reason']),
        }),
      );
    }
    const usage = asRecord(msg['usage']);
    if (usage) {
      out.push(
        this.event<'usage'>({
          kind: 'usage',
          inputTokens: asNumber(usage['input_tokens']),
          outputTokens: asNumber(usage['output_tokens']),
        }),
      );
    }
    return out;
  }

  private handleUser(obj: Record<string, unknown>): AgentEvent[] {
    const msg = asRecord(obj['message']);
    const content = msg?.['content'];
    if (!Array.isArray(content)) {
      return [];
    }
    const out: AgentEvent[] = [];
    for (const blockRaw of content) {
      const block = asRecord(blockRaw);
      if (block && block['type'] === 'tool_result') {
        out.push(
          this.event<'tool_result'>({
            kind: 'tool_result',
            toolId: asString(block['tool_use_id']),
            output: block['content'],
            isError: asBoolean(block['is_error']) ?? false,
          }),
        );
      }
    }
    return out;
  }

  private handleRateLimit(obj: Record<string, unknown>): AgentEvent[] {
    const info = asRecord(obj['rate_limit_info']);
    const status = info && asString(info['status']);
    // Only surface as an error when the CLI tells us we're actually limited.
    if (status && status !== 'allowed') {
      return [this.errorEvent('rate_limit', `rate limit status: ${status}`, true)];
    }
    return [];
  }

  private handleResult(obj: Record<string, unknown>): AgentEvent[] {
    this.sawResult = true;
    const sessionId = asString(obj['session_id']);
    if (sessionId) {
      this.sessionId = sessionId;
    }
    const isError = asBoolean(obj['is_error']) ?? false;
    const costUsd = asNumber(obj['total_cost_usd']);
    const out: AgentEvent[] = [];
    if (costUsd != null) {
      out.push(this.event<'usage'>({ kind: 'usage', costUsd }));
    }
    out.push(
      this.event<'run_result'>({
        kind: 'run_result',
        status: isError ? 'error' : 'success',
        isError,
        finalText: asString(obj['result']),
        durationMs: asNumber(obj['duration_ms']),
        numTurns: asNumber(obj['num_turns']),
        costUsd,
        sessionId,
      }),
    );
    return out;
  }
}

/** Adapter driving the `claude` CLI. */
export class ClaudeAdapter implements AgentAdapter {
  readonly kind = 'claude' as const;
  readonly capabilities: AgentCapabilities = {
    streaming: true,
    toolDetail: true,
    livePermission: false,
    cost: true,
    resume: true,
    sessionInjection: true,
  };

  buildSpawn(req: RunRequest): SpawnSpec {
    const args = [
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
    ];
    if (req.model) {
      args.push('--model', req.model);
    }
    if (req.permissionMode) {
      args.push('--permission-mode', req.permissionMode);
    }
    if (req.sessionId) {
      args.push('--session-id', req.sessionId);
    }
    // Tool allow/deny lists from the run's permission profile. claude accepts
    // both `--allowed-tools`/`--disallowed-tools` and the camelCase aliases; we
    // use the kebab form and pass a single comma-separated value (claude's flag
    // is variadic and accepts "comma or space-separated" lists).
    if (req.allowTools?.length) {
      args.push('--allowed-tools', req.allowTools.join(','));
    }
    if (req.denyTools?.length) {
      args.push('--disallowed-tools', req.denyTools.join(','));
    }
    // Allow the agent to read the worktree even if cwd differs.
    // IMPORTANT: use the `--add-dir=<value>` form, NOT `--add-dir <value>`.
    // claude's --add-dir is variadic and greedily swallows the trailing
    // positional prompt when passed space-separated, producing
    // "Input must be provided ... when using --print". The `=` form binds the
    // value to the flag and leaves the prompt as the sole positional.
    args.push(`--add-dir=${req.cwd}`);
    if (req.extraArgs?.length) {
      args.push(...req.extraArgs);
    }
    // End-of-options guard: everything after `--` is a positional, so an
    // untrusted prompt that begins with `-`/`--` can never be parsed as a CLI
    // flag (e.g. `--dangerously-skip-permissions`). The prompt stays the sole
    // trailing positional.
    args.push('--', req.prompt);
    return {
      cmd: req.binPath,
      args,
      cwd: req.cwd,
      env: childEnv(req.env),
    };
  }

  createParser(runId: string): AgentParser {
    return new ClaudeParser(runId);
  }
}
