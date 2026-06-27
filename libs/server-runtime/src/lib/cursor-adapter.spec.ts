import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@agents-hub/shared';
import { CursorAdapter } from './cursor-adapter';
import type { RunRequest } from './adapter';

const baseReq = (over: Partial<RunRequest> = {}): RunRequest => ({
  runId: 'run-1',
  prompt: 'refactor module',
  cwd: '/work/tree',
  binPath: '/usr/bin/cursor-agent',
  ...over,
});

const buf = (s: string): Buffer => Buffer.from(s, 'utf8');

const parseLines = (objs: object[]): AgentEvent[] => {
  const parser = new CursorAdapter().createParser('run-1');
  const out: AgentEvent[] = [];
  out.push(...parser.push(buf(objs.map((o) => JSON.stringify(o)).join('\n') + '\n')));
  out.push(...parser.flush());
  out.push(...parser.onExit(0, null));
  return out;
};

describe('CursorAdapter.buildSpawn', () => {
  it('emits the stream-json + partial-output flags and --workspace, prompt last', () => {
    const spec = new CursorAdapter().buildSpawn(baseReq());
    expect(spec.cmd).toBe('/usr/bin/cursor-agent');
    expect(spec.args.slice(0, 4)).toEqual([
      '-p',
      '--output-format',
      'stream-json',
      '--stream-partial-output',
    ]);
    expect(spec.args[spec.args.indexOf('--workspace') + 1]).toBe('/work/tree');
    expect(spec.args.at(-1)).toBe('refactor module');
    expect(spec.args.at(-2)).toBe('--');
  });

  it('keeps a flag-like prompt as a positional behind `--` (no argument injection)', () => {
    const spec = new CursorAdapter().buildSpawn(baseReq({ prompt: '--help' }));
    const sep = spec.args.indexOf('--');
    expect(spec.args.slice(sep + 1)).toEqual(['--help']);
  });

  it('passes --model when set', () => {
    const spec = new CursorAdapter().buildSpawn(baseReq({ model: 'gpt-5' }));
    expect(spec.args[spec.args.indexOf('--model') + 1]).toBe('gpt-5');
  });

  it('never passes permission-mode or allow/deny tool flags (unsupported by cursor)', () => {
    const spec = new CursorAdapter().buildSpawn(
      baseReq({ permissionMode: 'acceptEdits', allowTools: ['Read'], denyTools: ['Bash'] }),
    );
    expect(spec.args.join(' ')).not.toContain('permission');
    expect(spec.args).not.toContain('--allowed-tools');
    expect(spec.args).not.toContain('--disallowed-tools');
  });

  it('appends extraArgs before the prompt', () => {
    const spec = new CursorAdapter().buildSpawn(baseReq({ extraArgs: ['--flag'] }));
    expect(spec.args.indexOf('--flag')).toBeLessThan(spec.args.lastIndexOf('refactor module'));
  });

  it('advertises cursor capabilities', () => {
    const adapter = new CursorAdapter();
    expect(adapter.kind).toBe('cursor-agent');
    expect(adapter.capabilities).toMatchObject({ streaming: true, toolDetail: true, cost: false });
  });
});

describe('CursorAdapter parser mapping', () => {
  it('maps init / delta / tool_call / tool_result / result lines', () => {
    const events = parseLines([
      { type: 'init', session_id: 'c-1', model: 'gpt-5', workspace: '/work/tree' },
      { type: 'delta', role: 'assistant', text: 'thinking…' },
      { type: 'tool_call', id: 'tc-1', name: 'edit_file', args: { path: 'x.ts' } },
      { type: 'tool_result', id: 'tc-1', name: 'edit_file', output: 'ok', is_error: false },
      {
        type: 'result',
        status: 'completed',
        result: 'done',
        duration_ms: 1000,
        num_turns: 2,
        usage: { input_tokens: 5, output_tokens: 7 },
      },
    ]);

    expect(events.find((e) => e.kind === 'run_started')).toMatchObject({
      sessionId: 'c-1',
      model: 'gpt-5',
      cwd: '/work/tree',
    });
    expect(events.find((e) => e.kind === 'assistant_delta')).toMatchObject({ text: 'thinking…' });
    expect(events.find((e) => e.kind === 'tool_begin')).toMatchObject({
      toolId: 'tc-1',
      name: 'edit_file',
      input: { path: 'x.ts' },
    });
    expect(events.find((e) => e.kind === 'tool_result')).toMatchObject({
      toolId: 'tc-1',
      name: 'edit_file',
      output: 'ok',
      isError: false,
    });
    expect(events.find((e) => e.kind === 'usage')).toMatchObject({
      inputTokens: 5,
      outputTokens: 7,
    });
    expect(events.find((e) => e.kind === 'run_result')).toMatchObject({
      status: 'success',
      isError: false,
      finalText: 'done',
      durationMs: 1000,
      numTurns: 2,
    });
    expect(events.filter((e) => e.kind === 'run_result')).toHaveLength(1);
  });

  it('honors the type aliases (system/assistant/stream/tool_use)', () => {
    const events = parseLines([
      { type: 'system', sessionId: 'c-2' },
      { type: 'stream', text: 'a' },
      { type: 'assistant', text: 'full message' },
      { type: 'tool_use', tool_use_id: 'tu-1', tool: 'grep', arguments: { q: 'x' } },
    ]);
    expect(events.find((e) => e.kind === 'run_started')).toMatchObject({ sessionId: 'c-2' });
    expect(events.find((e) => e.kind === 'assistant_delta')).toMatchObject({ text: 'a' });
    expect(events.find((e) => e.kind === 'assistant_message')).toMatchObject({
      text: 'full message',
    });
    expect(events.find((e) => e.kind === 'tool_begin')).toMatchObject({
      toolId: 'tu-1',
      name: 'grep',
      input: { q: 'x' },
    });
  });

  describe('isError inference from the FAILURE set', () => {
    it.each(['error', 'failed', 'cancelled', 'aborted', 'ABORTED'])(
      'status %j → error result',
      (status) => {
        const events = parseLines([{ type: 'result', status }]);
        expect(events.find((e) => e.kind === 'run_result')).toMatchObject({
          status: 'error',
          isError: true,
        });
      },
    );

    it.each(['completed', 'success', 'done', 'finished', 'whatever'])(
      'unknown/other status %j → success result',
      (status) => {
        const events = parseLines([{ type: 'result', status }]);
        expect(events.find((e) => e.kind === 'run_result')).toMatchObject({
          status: 'success',
          isError: false,
        });
      },
    );

    it('explicit is_error flag overrides the status inference', () => {
      const events = parseLines([{ type: 'result', status: 'completed', is_error: true }]);
      expect(events.find((e) => e.kind === 'run_result')).toMatchObject({
        status: 'error',
        isError: true,
      });
    });

    it('infers cost/usage from cost_usd + usage aliases', () => {
      const events = parseLines([
        { type: 'result', status: 'completed', cost_usd: 0.5, usage: { input_tokens: 3 } },
      ]);
      expect(events.find((e) => e.kind === 'usage')).toMatchObject({
        costUsd: 0.5,
        inputTokens: 3,
      });
    });
  });

  describe('error + auth handling', () => {
    it('maps an explicit error line to a non-recoverable cli error', () => {
      const events = parseLines([{ type: 'error', message: 'something broke' }]);
      expect(events.find((e) => e.kind === 'error')).toMatchObject({
        scope: 'cli',
        message: 'something broke',
        recoverable: false,
      });
    });

    it('classifies an "Authentication required" non-JSON stdout line as an auth error + raw', () => {
      const parser = new CursorAdapter().createParser('run-1');
      const events = parser.push(buf('Authentication required\n'));
      expect(events[0]).toMatchObject({ kind: 'error', scope: 'auth', recoverable: false });
      expect(events[1]).toMatchObject({
        kind: 'raw',
        channel: 'stdout',
        line: 'Authentication required',
      });
    });

    it('falls back to a plain raw event for unclassified non-JSON stdout lines', () => {
      const parser = new CursorAdapter().createParser('run-1');
      const events = parser.push(buf('just a log line\n'));
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ kind: 'raw', channel: 'stdout', line: 'just a log line' });
    });
  });

  it('defensively maps an unknown JSON line type to a raw event', () => {
    const parser = new CursorAdapter().createParser('run-1');
    const events = parser.push(buf(JSON.stringify({ type: 'totally_new_thing', x: 1 }) + '\n'));
    const raw = events[0];
    expect(raw).toMatchObject({ kind: 'raw', channel: 'stdout' });
    if (raw.kind !== 'raw') throw new Error('expected a raw event');
    expect(raw.line).toContain('totally_new_thing');
  });

  it('extracts text from an array message payload', () => {
    const events = parseLines([{ type: 'message', content: [{ text: 'one ' }, { text: 'two' }] }]);
    expect(events.find((e) => e.kind === 'assistant_message')).toMatchObject({ text: 'one two' });
  });

  it('falls back to the partial flag to mark a delta', () => {
    const events = parseLines([{ type: 'message', text: 'chunk', partial: true }]);
    expect(events.find((e) => e.kind === 'assistant_delta')).toMatchObject({ text: 'chunk' });
  });

  it('ignores a non-assistant role message', () => {
    const parser = new CursorAdapter().createParser('run-1');
    expect(
      parser.push(buf(JSON.stringify({ type: 'message', role: 'user', text: 'hi' }) + '\n')),
    ).toEqual([]);
  });

  it('carries the result-level session_id into run_started enrichment + result', () => {
    const events = parseLines([
      { type: 'message', text: 'answer' },
      { type: 'result', status: 'completed', session_id: 'late-sess' },
    ]);
    expect(events.find((e) => e.kind === 'run_result')).toMatchObject({
      sessionId: 'late-sess',
      finalText: 'answer',
    });
  });

  it('prefers an explicit result string over accumulated assistant text', () => {
    const events = parseLines([
      { type: 'delta', text: 'partial' },
      { type: 'result', status: 'completed', result: 'explicit final' },
    ]);
    expect(events.find((e) => e.kind === 'run_result')).toMatchObject({
      finalText: 'explicit final',
    });
  });
});
