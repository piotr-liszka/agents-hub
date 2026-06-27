import { describe, expect, it } from 'vitest';
import type { AgentEvent } from '@agents-hub/shared';
import { BaseParser } from './base-parser';

/**
 * Minimal concrete parser to exercise BaseParser's shared machinery. Maps a
 * `{ type: 'echo', text }` line to an assistant_message (recording finalText),
 * a `{ type: 'result' }` line to a terminal run_result, a `{ type: 'boom' }`
 * line to a thrown error (to exercise the mapping-error guard), and everything
 * else falls through to the default `raw` handling.
 */
class TestParser extends BaseParser {
  constructor(runId = 'run-1') {
    super(runId, 'claude');
  }

  protected handleLine(obj: Record<string, unknown>): AgentEvent[] {
    switch (obj['type']) {
      case 'echo': {
        const text = String(obj['text'] ?? '');
        this.lastAssistantText = text;
        return [this.event<'assistant_message'>({ kind: 'assistant_message', text })];
      }
      case 'session':
        this.sessionId = String(obj['session_id']);
        return [];
      case 'result':
        this.sawResult = true;
        return [
          this.event<'run_result'>({
            kind: 'run_result',
            status: 'success',
            isError: false,
          }),
        ];
      case 'boom':
        throw new Error('kaboom');
      default:
        return super.handleNonJsonLine(JSON.stringify(obj));
    }
  }
}

const buf = (s: string): Buffer => Buffer.from(s, 'utf8');

describe('BaseParser', () => {
  describe('JSON parsing never throws', () => {
    it('routes malformed JSON to a raw stdout event instead of throwing', () => {
      const p = new TestParser();
      const events = p.push(buf('{not valid json\n'));
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        kind: 'raw',
        channel: 'stdout',
        line: '{not valid json',
      });
    });

    it('routes a mapping error to a parse error event + a raw stdout event', () => {
      const p = new TestParser();
      const events = p.push(buf('{"type":"boom"}\n'));
      expect(events).toHaveLength(2);
      expect(events[0]).toMatchObject({ kind: 'error', scope: 'parse', recoverable: true });
      expect((events[0] as { message: string }).message).toContain('kaboom');
      expect(events[1]).toMatchObject({ kind: 'raw', channel: 'stdout', line: '{"type":"boom"}' });
    });
  });

  describe('seq monotonicity', () => {
    it('assigns a strictly increasing seq starting at 0 across all surfaces', () => {
      const p = new TestParser();
      const events: AgentEvent[] = [];
      events.push(...p.push(buf('{"type":"echo","text":"a"}\n{"type":"echo","text":"b"}\n')));
      events.push(...p.onStderr(buf('authentication required\n')));
      events.push(...p.push(buf('partial-no-newline')));
      events.push(...p.flush());
      events.push(...p.onExit(0, null));

      const seqs = events.map((e) => e.seq);
      expect(seqs[0]).toBe(0);
      for (let i = 1; i < seqs.length; i++) {
        expect(seqs[i]).toBe(seqs[i - 1] + 1);
      }
    });

    it('flush continues the seq sequence from push', () => {
      const p = new TestParser();
      const pushed = p.push(buf('{"type":"echo","text":"a"}\nleftov'));
      const flushed = p.flush();
      expect(pushed[0].seq).toBe(0);
      // 'leftov' is not valid JSON → raw event on flush, next seq.
      expect(flushed[0].seq).toBe(1);
      expect(flushed[0]).toMatchObject({ kind: 'raw', line: 'leftov' });
    });

    it('flush with no buffered tail returns no events and does not bump seq', () => {
      const p = new TestParser();
      p.push(buf('{"type":"echo","text":"a"}\n'));
      expect(p.flush()).toEqual([]);
      // Next event still gets seq 1 (flush did not consume a seq).
      const ev = p.error('cli', 'x', false);
      expect(ev.seq).toBe(1);
    });
  });

  describe('stderr classification', () => {
    it.each([
      'Authentication required',
      'not authenticated',
      'Please log in',
      'please login',
      'Unauthorized',
      'invalid api key',
      'login required',
    ])('classifies %j as a non-recoverable auth error', (line) => {
      const p = new TestParser();
      const events = p.onStderr(buf(`${line}\n`));
      expect(events[0]).toMatchObject({ kind: 'error', scope: 'auth', recoverable: false });
      expect(events[1]).toMatchObject({ kind: 'raw', channel: 'stderr', line });
    });

    it.each([
      'rate limit exceeded',
      'rate-limit hit',
      'HTTP 429',
      'too many requests',
      'server overloaded',
    ])('classifies %j as a recoverable rate_limit error', (line) => {
      const p = new TestParser();
      const events = p.onStderr(buf(`${line}\n`));
      expect(events[0]).toMatchObject({ kind: 'error', scope: 'rate_limit', recoverable: true });
      expect(events[1]).toMatchObject({ kind: 'raw', channel: 'stderr', line });
    });

    it('emits only a raw event for an unclassified stderr line', () => {
      const p = new TestParser();
      const events = p.onStderr(buf('just some log noise\n'));
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        kind: 'raw',
        channel: 'stderr',
        line: 'just some log noise',
      });
    });

    it('handles multiple stderr lines and strips trailing CR, dropping blanks', () => {
      const p = new TestParser();
      const events = p.onStderr(buf('first\r\n\nUnauthorized\r\n'));
      // first → raw; blank dropped; Unauthorized → auth error + raw.
      expect(events.map((e) => e.kind)).toEqual(['raw', 'error', 'raw']);
      expect(events[1]).toMatchObject({ scope: 'auth' });
      expect(events[2]).toMatchObject({ line: 'Unauthorized' });
    });
  });

  describe('onExit result synthesis', () => {
    it('synthesizes a success run_result for exit code 0', () => {
      const p = new TestParser();
      const events = p.onExit(0, null);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ kind: 'run_result', status: 'success', isError: false });
    });

    it('synthesizes an error run_result for a non-zero exit code', () => {
      const p = new TestParser();
      const events = p.onExit(1, null);
      expect(events[0]).toMatchObject({ kind: 'run_result', status: 'error', isError: true });
    });

    it.each(['SIGINT', 'SIGTERM', 'SIGKILL'])(
      'synthesizes a cancelled run_result (not error) for %s',
      (signal) => {
        const p = new TestParser();
        const events = p.onExit(null, signal);
        expect(events[0]).toMatchObject({
          kind: 'run_result',
          status: 'cancelled',
          isError: false,
        });
      },
    );

    it('treats a non-cancel signal with non-zero code as error', () => {
      const p = new TestParser();
      const events = p.onExit(137, 'SIGSEGV');
      expect(events[0]).toMatchObject({ kind: 'run_result', status: 'error', isError: true });
    });

    it('carries accumulated assistant text + session id into the synthesized result', () => {
      const p = new TestParser();
      p.push(buf('{"type":"session","session_id":"sess-9"}\n'));
      p.push(buf('{"type":"echo","text":"final answer"}\n'));
      const events = p.onExit(0, null);
      expect(events[0]).toMatchObject({
        kind: 'run_result',
        finalText: 'final answer',
        sessionId: 'sess-9',
      });
      expect((events[0] as { durationMs: number }).durationMs).toBeGreaterThanOrEqual(0);
    });

    it('does NOT synthesize a result once a real terminal result was seen', () => {
      const p = new TestParser();
      const real = p.push(buf('{"type":"result"}\n'));
      expect(real).toHaveLength(1);
      expect(real[0]).toMatchObject({ kind: 'run_result' });
      expect(p.onExit(0, null)).toEqual([]);
    });

    it('emits exactly one terminal run_result over a full lifecycle', () => {
      const p = new TestParser();
      const events: AgentEvent[] = [];
      events.push(...p.push(buf('{"type":"echo","text":"hi"}\n{"type":"result"}\n')));
      events.push(...p.flush());
      events.push(...p.onExit(0, null));
      const terminals = events.filter((e) => e.kind === 'run_result');
      expect(terminals).toHaveLength(1);
    });
  });

  describe('error() / errorResult() public helpers', () => {
    it('error() stamps the parser seq and builds an error event', () => {
      const p = new TestParser();
      p.push(buf('{"type":"echo","text":"a"}\n')); // consumes seq 0
      const ev = p.error('spawn', 'spawn failed: boom', false);
      expect(ev).toMatchObject({
        kind: 'error',
        scope: 'spawn',
        message: 'spawn failed: boom',
        recoverable: false,
        seq: 1,
        runId: 'run-1',
        cli: 'claude',
      });
    });

    it('errorResult() marks sawResult and emits a terminal error run_result', () => {
      const p = new TestParser();
      const ev = p.errorResult();
      expect(ev).toMatchObject({ kind: 'run_result', status: 'error', isError: true, seq: 0 });
      // sawResult is now set: onExit must not synthesize a second result.
      expect(p.onExit(1, null)).toEqual([]);
    });

    it('error() then errorResult() stay on a continuous seq sequence', () => {
      const p = new TestParser();
      const err = p.error('spawn', 'x', false);
      const res = p.errorResult();
      expect(err.seq).toBe(0);
      expect(res.seq).toBe(1);
    });
  });
});
