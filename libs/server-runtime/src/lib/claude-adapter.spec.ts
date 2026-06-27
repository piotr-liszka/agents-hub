import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@agents-hub/shared';
import { ClaudeAdapter } from './claude-adapter';
import type { RunRequest } from './adapter';

const baseReq = (over: Partial<RunRequest> = {}): RunRequest => ({
  runId: 'run-1',
  prompt: 'do the thing',
  cwd: '/work/tree',
  binPath: '/usr/bin/claude',
  ...over,
});

const buf = (s: string): Buffer => Buffer.from(s, 'utf8');

/** Narrow the event union to all events of a given kind. */
const byKind = <K extends AgentEvent['kind']>(
  events: AgentEvent[],
  kind: K,
): Extract<AgentEvent, { kind: K }>[] =>
  events.filter((e): e is Extract<AgentEvent, { kind: K }> => e.kind === kind);

/** Feed newline-joined JSON lines through a fresh parser. */
const parseLines = (lines: object[]): AgentEvent[] => {
  const parser = new ClaudeAdapter().createParser('run-1');
  const out: AgentEvent[] = [];
  out.push(...parser.push(buf(lines.map((l) => JSON.stringify(l)).join('\n') + '\n')));
  out.push(...parser.flush());
  out.push(...parser.onExit(0, null));
  return out;
};

describe('ClaudeAdapter.buildSpawn', () => {
  it('emits the canonical stream-json flag set with the prompt last', () => {
    const spec = new ClaudeAdapter().buildSpawn(baseReq());
    expect(spec.cmd).toBe('/usr/bin/claude');
    expect(spec.cwd).toBe('/work/tree');
    expect(spec.args.slice(0, 5)).toEqual([
      '-p',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
    ]);
    expect(spec.args.at(-1)).toBe('do the thing');
    // The prompt is fenced behind an end-of-options `--`.
    expect(spec.args.at(-2)).toBe('--');
  });

  it('keeps a flag-like prompt as a positional behind `--` (no argument injection)', () => {
    const spec = new ClaudeAdapter().buildSpawn(
      baseReq({ prompt: '--dangerously-skip-permissions' }),
    );
    const sep = spec.args.indexOf('--');
    expect(sep).toBeGreaterThanOrEqual(0);
    // Everything after `--` is positional; the malicious flag is the prompt.
    expect(spec.args.slice(sep + 1)).toEqual(['--dangerously-skip-permissions']);
  });

  it('passes --model, --permission-mode, and --session-id when provided', () => {
    const spec = new ClaudeAdapter().buildSpawn(
      baseReq({ model: 'opus', permissionMode: 'acceptEdits', sessionId: 'sess-1' }),
    );
    expect(spec.args).toContain('--model');
    expect(spec.args[spec.args.indexOf('--model') + 1]).toBe('opus');
    expect(spec.args[spec.args.indexOf('--permission-mode') + 1]).toBe('acceptEdits');
    expect(spec.args[spec.args.indexOf('--session-id') + 1]).toBe('sess-1');
  });

  it('omits optional flags when their fields are unset', () => {
    const spec = new ClaudeAdapter().buildSpawn(baseReq());
    expect(spec.args).not.toContain('--model');
    expect(spec.args).not.toContain('--permission-mode');
    expect(spec.args).not.toContain('--session-id');
    expect(spec.args).not.toContain('--allowed-tools');
    expect(spec.args).not.toContain('--disallowed-tools');
  });

  it('uses the equals-form --add-dir=<cwd> (never space-separated)', () => {
    const spec = new ClaudeAdapter().buildSpawn(baseReq({ cwd: '/work/tree' }));
    expect(spec.args).toContain('--add-dir=/work/tree');
    expect(spec.args).not.toContain('--add-dir');
  });

  it('maps allowTools/denyTools to comma-joined allow/deny flags', () => {
    const spec = new ClaudeAdapter().buildSpawn(
      baseReq({ allowTools: ['Read', 'Edit'], denyTools: ['Bash'] }),
    );
    expect(spec.args[spec.args.indexOf('--allowed-tools') + 1]).toBe('Read,Edit');
    expect(spec.args[spec.args.indexOf('--disallowed-tools') + 1]).toBe('Bash');
  });

  it('appends extraArgs before the positional prompt', () => {
    const spec = new ClaudeAdapter().buildSpawn(baseReq({ extraArgs: ['--foo', 'bar'] }));
    const promptIdx = spec.args.lastIndexOf('do the thing');
    expect(spec.args.indexOf('--foo')).toBeLessThan(promptIdx);
    expect(spec.args.indexOf('bar')).toBeLessThan(promptIdx);
  });

  it('advertises its kind and capabilities', () => {
    const adapter = new ClaudeAdapter();
    expect(adapter.kind).toBe('claude');
    expect(adapter.capabilities).toMatchObject({ streaming: true, toolDetail: true, cost: true });
  });
});

describe('ClaudeAdapter parser mapping', () => {
  it('maps a canned claude stream-json transcript into normalized events', () => {
    const events = parseLines([
      {
        type: 'system',
        subtype: 'init',
        session_id: 'sess-abc',
        model: 'claude-opus',
        cwd: '/work/tree',
        tools: ['Read', 'Bash'],
      },
      {
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } },
      },
      {
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'lo' } },
      },
      {
        type: 'assistant',
        message: {
          content: [
            { type: 'text', text: 'Hello there' },
            { type: 'tool_use', id: 'tool-1', name: 'Read', input: { path: 'a.ts' } },
          ],
          stop_reason: 'tool_use',
          usage: { input_tokens: 12, output_tokens: 34 },
        },
      },
      {
        type: 'user',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'tool-1', content: 'file body', is_error: false },
          ],
        },
      },
      {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'All done',
        duration_ms: 4200,
        num_turns: 3,
        total_cost_usd: 0.0123,
        usage: { input_tokens: 12, output_tokens: 34 },
        session_id: 'sess-abc',
      },
    ]);

    const kinds = events.map((e) => e.kind);
    // No synthesized result: a real `result` line was present.
    expect(kinds.filter((k) => k === 'run_result')).toHaveLength(1);

    expect(events.find((e) => e.kind === 'run_started')).toMatchObject({
      sessionId: 'sess-abc',
      model: 'claude-opus',
      cwd: '/work/tree',
      availableTools: ['Read', 'Bash'],
    });

    expect(byKind(events, 'assistant_delta').map((e) => e.text)).toEqual(['Hel', 'lo']);

    expect(events.find((e) => e.kind === 'assistant_message')).toMatchObject({
      text: 'Hello there',
      stopReason: 'tool_use',
    });

    expect(events.find((e) => e.kind === 'tool_begin')).toMatchObject({
      toolId: 'tool-1',
      name: 'Read',
      input: { path: 'a.ts' },
    });

    expect(events.find((e) => e.kind === 'tool_result')).toMatchObject({
      toolId: 'tool-1',
      output: 'file body',
      isError: false,
    });

    // Per-message token usage AND the final cost usage event.
    const usages = byKind(events, 'usage');
    expect(usages.some((u) => u.inputTokens === 12 && u.outputTokens === 34)).toBe(true);
    expect(usages.some((u) => u.costUsd === 0.0123)).toBe(true);

    expect(events.find((e) => e.kind === 'run_result')).toMatchObject({
      status: 'success',
      isError: false,
      finalText: 'All done',
      durationMs: 4200,
      numTurns: 3,
      costUsd: 0.0123,
      sessionId: 'sess-abc',
    });
  });

  it('maps a result with is_error true to an error run_result', () => {
    const events = parseLines([{ type: 'result', is_error: true, result: 'boom' }]);
    expect(events.find((e) => e.kind === 'run_result')).toMatchObject({
      status: 'error',
      isError: true,
    });
  });

  it('ignores a system line that is not the init subtype', () => {
    const parser = new ClaudeAdapter().createParser('run-1');
    expect(parser.push(buf(JSON.stringify({ type: 'system', subtype: 'other' }) + '\n'))).toEqual(
      [],
    );
  });

  it('surfaces a rate_limit_event with a non-allowed status as a recoverable error', () => {
    const parser = new ClaudeAdapter().createParser('run-1');
    const events = parser.push(
      buf(
        JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'limited' } }) + '\n',
      ),
    );
    expect(events[0]).toMatchObject({ kind: 'error', scope: 'rate_limit', recoverable: true });
  });

  it('does not surface a rate_limit_event with status "allowed"', () => {
    const parser = new ClaudeAdapter().createParser('run-1');
    expect(
      parser.push(
        buf(
          JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } }) +
            '\n',
        ),
      ),
    ).toEqual([]);
  });

  it('passes an unrecognized line type through as a raw stdout event', () => {
    const parser = new ClaudeAdapter().createParser('run-1');
    const events = parser.push(buf(JSON.stringify({ type: 'mystery', a: 1 }) + '\n'));
    expect(events[0]).toMatchObject({ kind: 'raw', channel: 'stdout' });
    expect(byKind(events, 'raw')[0].line).toContain('mystery');
  });
});
