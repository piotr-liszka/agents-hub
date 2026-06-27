import type { AgentEvent } from '@agents-hub/shared';
import { describe, expect, it } from 'vitest';
import {
  CATEGORY_RANK,
  categoryOf,
  eventToLine,
  parseDiff,
  promptTitle,
  statusHeader,
} from './run-view';

function ev(partial: Partial<AgentEvent> & { kind: AgentEvent['kind'] }): AgentEvent {
  return { runId: 'r', cli: 'claude', ts: 0, seq: 0, ...partial } as AgentEvent;
}

describe('run-view', () => {
  describe('categoryOf', () => {
    it('maps statuses to buckets', () => {
      expect(categoryOf('queued')).toBe('working');
      expect(categoryOf('running')).toBe('working');
      expect(categoryOf('awaiting_review')).toBe('review');
      expect(categoryOf('succeeded')).toBe('done');
      expect(categoryOf('failed')).toBe('done');
      expect(categoryOf('rejected')).toBe('done');
    });
  });

  it('ranks review before working before done', () => {
    expect(CATEGORY_RANK.review).toBeLessThan(CATEGORY_RANK.working);
    expect(CATEGORY_RANK.working).toBeLessThan(CATEGORY_RANK.done);
  });

  describe('statusHeader', () => {
    it('labels each status', () => {
      expect(statusHeader('running').label).toBe('Working');
      expect(statusHeader('awaiting_review').label).toBe('Ready to review');
      expect(statusHeader('succeeded').label).toBe('Done');
      expect(statusHeader('failed').label).toBe('Failed');
    });
  });

  describe('promptTitle', () => {
    it('uses the first non-empty line, trimmed', () => {
      expect(promptTitle('\n\n  Add OAuth  \nmore')).toBe('Add OAuth');
      expect(promptTitle('single line')).toBe('single line');
    });
  });

  describe('eventToLine', () => {
    it('renders run_started with model', () => {
      expect(eventToLine(ev({ kind: 'run_started', model: 'opus' }))).toEqual({
        kind: 'cmd',
        text: 'run started · opus',
      });
    });
    it('renders assistant_message text, skipping empties', () => {
      expect(eventToLine(ev({ kind: 'assistant_message', text: 'hi' }))).toEqual({
        kind: 'out',
        who: 'agent',
        text: 'hi',
      });
      expect(eventToLine(ev({ kind: 'assistant_message', text: '   ' }))).toBeNull();
    });
    it('renders tool begin/result', () => {
      expect(eventToLine(ev({ kind: 'tool_begin', name: 'Bash' }))).toEqual({
        kind: 'cmd',
        text: 'Bash',
      });
      expect(eventToLine(ev({ kind: 'tool_result', name: 'Bash', isError: true }))).toEqual({
        kind: 'warn',
        text: 'Bash failed',
      });
      expect(eventToLine(ev({ kind: 'tool_result', name: 'Bash' }))).toEqual({
        kind: 'ok',
        text: 'Bash ok',
      });
    });
    it('renders usage cost only when present', () => {
      expect(eventToLine(ev({ kind: 'usage', costUsd: 0.5 }))?.text).toBe('cost $0.5000');
      expect(eventToLine(ev({ kind: 'usage' }))).toBeNull();
    });
    it('renders run_result with duration', () => {
      expect(
        eventToLine(
          ev({ kind: 'run_result', status: 'success', isError: false, durationMs: 38000 }),
        ),
      ).toEqual({ kind: 'ok', text: 'run success · 38s' });
    });
    it('renders stderr raw lines only', () => {
      expect(eventToLine(ev({ kind: 'raw', channel: 'stderr', line: 'boom' }))).toEqual({
        kind: 'out',
        text: 'boom',
      });
      expect(eventToLine(ev({ kind: 'raw', channel: 'stdout', line: 'x' }))).toBeNull();
    });
    it('skips assistant_delta and unknown', () => {
      expect(eventToLine(ev({ kind: 'assistant_delta', text: 'x' }))).toBeNull();
    });
  });

  describe('parseDiff', () => {
    it('classifies diff lines', () => {
      const lines = parseDiff(
        'diff --git a b\nindex 1..2\n--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n ctx',
      );
      expect(lines.map((l) => l.kind)).toEqual([
        'meta',
        'meta',
        'meta',
        'meta',
        'hunk',
        'del',
        'add',
        'ctx',
      ]);
    });
    it('returns empty for an empty patch', () => {
      expect(parseDiff('')).toEqual([]);
    });
  });
});
