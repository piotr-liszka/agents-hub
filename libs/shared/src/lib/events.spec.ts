import { expectTypeOf } from 'vitest';
import {
  RUN_EVENT,
  RUN_STATUS,
  WORKFLOW_STATUS,
  type RunEventBusMessage,
  type RunStatusBusMessage,
  type WorkflowStatusBusMessage,
} from './events';
import type { AgentEvent, AgentEventKind, RunResult } from './agent-events';
import type { RunStatus } from './run';
import type { AgentKind } from './agent-kind';

/**
 * Tests for the runtime exports of `@agents-hub/shared` plus compile-time
 * assertions on the contract types. The event-name VALUES double as WebSocket
 * channel labels and are part of the wire contract, so they are pinned here.
 */
describe('shared event-bus constants', () => {
  it('pins the wire-contract channel labels (MUST NOT change)', () => {
    expect(RUN_EVENT).toBe('run.event');
    expect(RUN_STATUS).toBe('run.status');
    expect(WORKFLOW_STATUS).toBe('workflow.status');
  });

  it('keeps the three channel labels distinct', () => {
    const set = new Set([RUN_EVENT, RUN_STATUS, WORKFLOW_STATUS]);
    expect(set.size).toBe(3);
  });
});

describe('shared type contracts (compile-time)', () => {
  it('AgentKind is the closed CLI union', () => {
    expectTypeOf<AgentKind>().toEqualTypeOf<'claude' | 'gemini' | 'cursor-agent'>();
  });

  it('RunStatus is the closed lifecycle union', () => {
    expectTypeOf<RunStatus>().toEqualTypeOf<
      'queued' | 'running' | 'awaiting_review' | 'succeeded' | 'failed' | 'cancelled' | 'rejected'
    >();
  });

  it('AgentEventKind enumerates every variant of the AgentEvent union', () => {
    expectTypeOf<AgentEventKind>().toEqualTypeOf<
      | 'run_started'
      | 'assistant_delta'
      | 'assistant_message'
      | 'tool_begin'
      | 'tool_result'
      | 'permission_request'
      | 'usage'
      | 'error'
      | 'run_result'
      | 'raw'
    >();
  });

  it('AgentEvent is exhaustively discriminated by `kind`', () => {
    // A `satisfies`-driven exhaustiveness check: a switch over every `kind`
    // with a `never` default fails to compile if a variant is added without a
    // matching arm — pinning union exhaustiveness at build time.
    const describe = (e: AgentEvent): string => {
      switch (e.kind) {
        case 'run_started':
        case 'assistant_delta':
        case 'assistant_message':
        case 'tool_begin':
        case 'tool_result':
        case 'permission_request':
        case 'usage':
        case 'error':
        case 'run_result':
        case 'raw':
          return e.kind;
        default: {
          const _exhaustive: never = e;
          return _exhaustive;
        }
      }
    };

    const sample: AgentEvent = {
      runId: 'r1',
      cli: 'claude',
      ts: 1,
      seq: 0,
      kind: 'assistant_message',
      text: 'hi',
    };
    expect(describe(sample)).toBe('assistant_message');
  });

  it('RunResult mirrors the terminal run_result envelope payload shape', () => {
    const result = {
      runId: 'r1',
      status: 'success',
      isError: false,
      finalText: 'done',
      durationMs: 10,
      numTurns: 1,
      costUsd: 0.1,
      sessionId: 's1',
    } satisfies RunResult;
    expectTypeOf(result.status).toEqualTypeOf<'success' | 'error' | 'cancelled'>();
  });

  it('bus message payloads carry the expected fields', () => {
    expectTypeOf<RunEventBusMessage>().toMatchTypeOf<{
      runId: string;
      event: AgentEvent;
    }>();
    expectTypeOf<RunStatusBusMessage>().toMatchTypeOf<{
      runId: string;
      status: RunStatus;
    }>();
    expectTypeOf<WorkflowStatusBusMessage>().toMatchTypeOf<{
      workflowRunId: string;
    }>();

    // The generic on RunStatusBusMessage binds the entity type for `run`.
    const msg: RunStatusBusMessage<{ id: string }> = {
      runId: 'r1',
      status: 'running',
      run: { id: 'r1' },
    };
    expect(msg.run.id).toBe('r1');
  });
});
