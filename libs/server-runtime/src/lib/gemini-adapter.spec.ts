import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@agents-hub/shared';
import { GeminiAdapter } from './gemini-adapter';
import type { RunRequest } from './adapter';

const baseReq = (over: Partial<RunRequest> = {}): RunRequest => ({
  runId: 'run-1',
  prompt: 'summarize the repo',
  cwd: '/work/tree',
  binPath: '/usr/bin/gemini',
  ...over,
});

const buf = (s: string): Buffer => Buffer.from(s, 'utf8');

/** Narrow the event union to all events of a given kind. */
const byKind = <K extends AgentEvent['kind']>(
  events: AgentEvent[],
  kind: K,
): Extract<AgentEvent, { kind: K }>[] =>
  events.filter((e): e is Extract<AgentEvent, { kind: K }> => e.kind === kind);

describe('GeminiAdapter.buildSpawn', () => {
  it('leads with -o stream-json and puts the prompt last, behind `--`', () => {
    const spec = new GeminiAdapter().buildSpawn(baseReq());
    expect(spec.cmd).toBe('/usr/bin/gemini');
    expect(spec.args[0]).toBe('-o');
    expect(spec.args[1]).toBe('stream-json');
    expect(spec.args.at(-1)).toBe('summarize the repo');
    expect(spec.args.at(-2)).toBe('--');
  });

  it('keeps a flag-like prompt as a positional behind `--` (no argument injection)', () => {
    const spec = new GeminiAdapter().buildSpawn(baseReq({ prompt: '--yolo' }));
    const sep = spec.args.indexOf('--');
    expect(spec.args.slice(sep + 1)).toEqual(['--yolo']);
  });

  it('passes --model and --approval-mode when provided', () => {
    const spec = new GeminiAdapter().buildSpawn(
      baseReq({ model: 'gemini-2.5-pro', permissionMode: 'default' }),
    );
    expect(spec.args[spec.args.indexOf('--model') + 1]).toBe('gemini-2.5-pro');
    expect(spec.args[spec.args.indexOf('--approval-mode') + 1]).toBe('default');
  });

  it('maps allowTools to a comma-joined --allowed-tools and ignores denyTools', () => {
    const spec = new GeminiAdapter().buildSpawn(
      baseReq({ allowTools: ['ReadFile', 'Shell'], denyTools: ['Write'] }),
    );
    expect(spec.args[spec.args.indexOf('--allowed-tools') + 1]).toBe('ReadFile,Shell');
    expect(spec.args).not.toContain('--disallowed-tools');
    expect(spec.args.join(' ')).not.toContain('Write');
  });

  it('omits optional flags when unset', () => {
    const spec = new GeminiAdapter().buildSpawn(baseReq());
    expect(spec.args).not.toContain('--model');
    expect(spec.args).not.toContain('--approval-mode');
    expect(spec.args).not.toContain('--allowed-tools');
  });

  it('appends extraArgs verbatim', () => {
    const spec = new GeminiAdapter().buildSpawn(baseReq({ extraArgs: ['--debug'] }));
    expect(spec.args).toContain('--debug');
  });

  it('advertises gemini capabilities with no cost reporting', () => {
    const adapter = new GeminiAdapter();
    expect(adapter.kind).toBe('gemini');
    expect(adapter.capabilities).toMatchObject({ streaming: true, cost: false, toolDetail: false });
  });
});

describe('GeminiAdapter parser mapping', () => {
  const parse = (lines: string[]): AgentEvent[] => {
    const parser = new GeminiAdapter().createParser('run-1');
    const out: AgentEvent[] = [];
    out.push(...parser.push(buf(lines.join('\n') + '\n')));
    out.push(...parser.flush());
    out.push(...parser.onExit(0, null));
    return out;
  };

  it('maps init / delta messages / result (tokens, no cost) into normalized events', () => {
    const events = parse([
      JSON.stringify({ type: 'init', session_id: 'g-1', model: 'gemini-2.5-pro' }),
      JSON.stringify({ type: 'message', role: 'model', text: 'Hel', delta: true }),
      JSON.stringify({ type: 'message', role: 'model', text: 'lo', delta: true }),
      JSON.stringify({
        type: 'result',
        status: 'success',
        stats: { input_tokens: 100, output_tokens: 50, duration_ms: 999, tool_calls: 2 },
      }),
    ]);

    expect(events.find((e) => e.kind === 'run_started')).toMatchObject({
      sessionId: 'g-1',
      model: 'gemini-2.5-pro',
    });

    expect(byKind(events, 'assistant_delta').map((e) => e.text)).toEqual(['Hel', 'lo']);

    const usage = byKind(events, 'usage')[0];
    expect(usage).toMatchObject({ inputTokens: 100, outputTokens: 50 });
    expect(usage.costUsd).toBeUndefined();

    expect(events.find((e) => e.kind === 'run_result')).toMatchObject({
      status: 'success',
      isError: false,
      finalText: 'Hello', // accumulated from the deltas
      durationMs: 999,
      numTurns: 2,
      sessionId: 'g-1',
    });
    expect(events.filter((e) => e.kind === 'run_result')).toHaveLength(1);
  });

  it('treats a non-success/completed status as an error result', () => {
    const events = parse([JSON.stringify({ type: 'result', status: 'failed' })]);
    expect(events.find((e) => e.kind === 'run_result')).toMatchObject({
      status: 'error',
      isError: true,
    });
  });

  it('treats status "completed" as success', () => {
    const events = parse([JSON.stringify({ type: 'result', status: 'completed' })]);
    expect(events.find((e) => e.kind === 'run_result')).toMatchObject({
      status: 'success',
      isError: false,
    });
  });

  it('emits a full assistant_message (not delta) when delta is not set', () => {
    const events = parse([JSON.stringify({ type: 'message', role: 'assistant', text: 'final' })]);
    expect(events.find((e) => e.kind === 'assistant_message')).toMatchObject({ text: 'final' });
  });

  it('extracts text from an array content payload', () => {
    const events = parse([
      JSON.stringify({
        type: 'message',
        role: 'model',
        content: [{ text: 'part-a ' }, { text: 'part-b' }],
      }),
    ]);
    expect(events.find((e) => e.kind === 'assistant_message')).toMatchObject({
      text: 'part-a part-b',
    });
  });

  it('ignores a non-assistant role message', () => {
    const parser = new GeminiAdapter().createParser('run-1');
    expect(
      parser.push(buf(JSON.stringify({ type: 'message', role: 'user', text: 'hi' }) + '\n')),
    ).toEqual([]);
  });

  it('tolerates the "Loaded cached credentials." non-JSON line silently', () => {
    const parser = new GeminiAdapter().createParser('run-1');
    expect(parser.push(buf('Loaded cached credentials.\n'))).toEqual([]);
  });

  it('emits a raw event for other non-JSON stdout lines', () => {
    const parser = new GeminiAdapter().createParser('run-1');
    const events = parser.push(buf('some other noise\n'));
    expect(events[0]).toMatchObject({ kind: 'raw', channel: 'stdout', line: 'some other noise' });
  });

  it('passes an unrecognized JSON line type through as raw', () => {
    const parser = new GeminiAdapter().createParser('run-1');
    const events = parser.push(buf(JSON.stringify({ type: 'whoknows' }) + '\n'));
    expect(events[0]).toMatchObject({ kind: 'raw', channel: 'stdout' });
  });
});
