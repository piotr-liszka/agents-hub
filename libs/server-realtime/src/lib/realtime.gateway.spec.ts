import type { ConfigService } from '@nestjs/config';
import {
  RUN_EVENT,
  RUN_STATUS,
  WORKFLOW_STATUS,
  type RunEventBusMessage,
  type RunStatusBusMessage,
  type WorkflowStatusBusMessage,
} from '@agents-hub/shared';
import type { Run, WorkflowRun } from '@agents-hub/server-database';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RealtimeGateway } from './realtime.gateway';

/** A mock `ws` socket: records what the gateway sends and how it closes. */
interface MockSocket {
  send: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  readyState: number;
  /** The 'message' handler the gateway registered, captured from `.on`. */
  fire(raw: unknown): void;
}

const WS_OPEN = 1;

function makeSocket(): MockSocket {
  const handlers: Record<string, (arg?: unknown) => void> = {};
  const socket: MockSocket = {
    send: vi.fn(),
    close: vi.fn(),
    on: vi.fn((event: string, listener: (arg?: unknown) => void) => {
      handlers[event] = listener;
    }),
    readyState: WS_OPEN,
    fire(raw: unknown) {
      handlers['message']?.(raw);
    },
  };
  return socket;
}

/** A ConfigService stub returning a fixed LOCAL_ACCESS_TOKEN (or none). */
function makeConfig(token?: string): ConfigService {
  return {
    get: vi.fn((key: string) => (key === 'LOCAL_ACCESS_TOKEN' ? token : undefined)),
  } as unknown as ConfigService;
}

/** Parse the single JSON frame sent to a socket at call index `i`. */
function frameAt(socket: MockSocket, i = 0): unknown {
  return JSON.parse(socket.send.mock.calls[i][0] as string);
}

const RUN_ID = 'run-A';

const runEventMsg: RunEventBusMessage = {
  runId: RUN_ID,
  event: {
    kind: 'assistant_message',
    runId: RUN_ID,
    cli: 'claude',
    ts: 1,
    seq: 1,
    text: 'hi',
  },
};

const runStatusMsg: RunStatusBusMessage<Run> = {
  runId: RUN_ID,
  status: 'succeeded',
  run: { id: RUN_ID, status: 'succeeded' } as Run,
};

const workflowStatusMsg: WorkflowStatusBusMessage<WorkflowRun> = {
  workflowRunId: 'wfr-1',
  status: 'succeeded',
  workflowRun: { id: 'wfr-1', status: 'succeeded' } as WorkflowRun,
};

describe('RealtimeGateway', () => {
  describe('loopback mode (no LOCAL_ACCESS_TOKEN)', () => {
    let gateway: RealtimeGateway;

    beforeEach(() => {
      gateway = new RealtimeGateway(makeConfig(undefined));
    });

    it('registers message + error listeners on connection', () => {
      const socket = makeSocket();
      gateway.handleConnection(socket);
      expect(socket.on).toHaveBeenCalledWith('message', expect.any(Function));
      expect(socket.on).toHaveBeenCalledWith('error', expect.any(Function));
    });

    it('relays a run event only to sockets subscribed to that runId', () => {
      const subscribed = makeSocket();
      const other = makeSocket();
      gateway.handleConnection(subscribed);
      gateway.handleConnection(other);
      subscribed.fire(JSON.stringify({ type: 'subscribe', runId: RUN_ID }));
      other.fire(JSON.stringify({ type: 'subscribe', runId: 'run-OTHER' }));

      gateway.onRunEvent(runEventMsg);

      expect(subscribed.send).toHaveBeenCalledTimes(1);
      expect(frameAt(subscribed)).toEqual({
        channel: RUN_EVENT,
        runId: RUN_ID,
        event: runEventMsg.event,
      });
      expect(other.send).not.toHaveBeenCalled();
    });

    it("relays to a '*' firehose subscriber regardless of runId", () => {
      const firehose = makeSocket();
      gateway.handleConnection(firehose);
      firehose.fire(JSON.stringify({ type: 'subscribe', runId: '*' }));

      gateway.onRunEvent(runEventMsg);
      gateway.onRunStatus(runStatusMsg);

      expect(firehose.send).toHaveBeenCalledTimes(2);
    });

    it('relays a run status frame with { status, run }', () => {
      const socket = makeSocket();
      gateway.handleConnection(socket);
      socket.fire(JSON.stringify({ type: 'subscribe', runId: RUN_ID }));

      gateway.onRunStatus(runStatusMsg);

      expect(frameAt(socket)).toEqual({
        channel: RUN_STATUS,
        runId: RUN_ID,
        data: { status: 'succeeded', run: { id: RUN_ID, status: 'succeeded' } },
      });
    });

    it('relays a workflow status frame keyed by workflowRunId', () => {
      const socket = makeSocket();
      gateway.handleConnection(socket);
      socket.fire(JSON.stringify({ type: 'subscribe', runId: 'wfr-1' }));

      gateway.onWorkflowStatus(workflowStatusMsg);

      expect(frameAt(socket)).toEqual({
        channel: WORKFLOW_STATUS,
        workflowRunId: 'wfr-1',
        data: {
          status: 'succeeded',
          workflowRun: { id: 'wfr-1', status: 'succeeded' },
        },
      });
    });

    it('stops relaying after unsubscribe', () => {
      const socket = makeSocket();
      gateway.handleConnection(socket);
      socket.fire(JSON.stringify({ type: 'subscribe', runId: RUN_ID }));
      socket.fire(JSON.stringify({ type: 'unsubscribe', runId: RUN_ID }));

      gateway.onRunEvent(runEventMsg);

      expect(socket.send).not.toHaveBeenCalled();
    });

    it('does not relay to a socket that never subscribed', () => {
      const socket = makeSocket();
      gateway.handleConnection(socket);

      gateway.onRunEvent(runEventMsg);

      expect(socket.send).not.toHaveBeenCalled();
    });

    it('skips a subscribed socket whose readyState is not OPEN', () => {
      const socket = makeSocket();
      gateway.handleConnection(socket);
      socket.fire(JSON.stringify({ type: 'subscribe', runId: RUN_ID }));
      socket.readyState = 0; // CONNECTING / not open

      gateway.onRunEvent(runEventMsg);

      expect(socket.send).not.toHaveBeenCalled();
    });

    it('ignores malformed (non-JSON) frames without throwing', () => {
      const socket = makeSocket();
      gateway.handleConnection(socket);
      expect(() => socket.fire('not json{')).not.toThrow();

      gateway.onRunEvent(runEventMsg);
      expect(socket.send).not.toHaveBeenCalled();
    });

    it('ignores a frame with a non-string runId', () => {
      const socket = makeSocket();
      gateway.handleConnection(socket);
      socket.fire(JSON.stringify({ type: 'subscribe', runId: 123 }));

      gateway.onRunEvent(runEventMsg);
      expect(socket.send).not.toHaveBeenCalled();
    });

    it('stops relaying after handleDisconnect cleans up', () => {
      const socket = makeSocket();
      gateway.handleConnection(socket);
      socket.fire(JSON.stringify({ type: 'subscribe', runId: RUN_ID }));
      gateway.handleDisconnect(socket);

      gateway.onRunEvent(runEventMsg);

      expect(socket.send).not.toHaveBeenCalled();
    });

    it('stops relaying after the socket fires an error (cleanup)', () => {
      const socket = makeSocket();
      gateway.handleConnection(socket);
      socket.fire(JSON.stringify({ type: 'subscribe', runId: RUN_ID }));
      // The gateway registered an 'error' listener that cleans up.
      const errorListener = socket.on.mock.calls.find((c) => c[0] === 'error')?.[1] as () => void;
      errorListener();

      gateway.onRunEvent(runEventMsg);
      expect(socket.send).not.toHaveBeenCalled();
    });

    it('swallows a throwing socket.send and keeps broadcasting to others', () => {
      const bad = makeSocket();
      const good = makeSocket();
      bad.send.mockImplementation(() => {
        throw new Error('socket gone');
      });
      gateway.handleConnection(bad);
      gateway.handleConnection(good);
      bad.fire(JSON.stringify({ type: 'subscribe', runId: RUN_ID }));
      good.fire(JSON.stringify({ type: 'subscribe', runId: RUN_ID }));

      expect(() => gateway.onRunEvent(runEventMsg)).not.toThrow();
      expect(good.send).toHaveBeenCalledTimes(1);
    });
  });

  describe('server mode (LOCAL_ACCESS_TOKEN set)', () => {
    const TOKEN = 's3cr3t';
    let gateway: RealtimeGateway;

    beforeEach(() => {
      gateway = new RealtimeGateway(makeConfig(TOKEN));
    });

    it('authenticates a connection that presents the token on the URL query', () => {
      const socket = makeSocket();
      gateway.handleConnection(socket, { url: `/ws?token=${TOKEN}` });
      socket.fire(JSON.stringify({ type: 'subscribe', runId: RUN_ID }));

      gateway.onRunEvent(runEventMsg);

      expect(socket.send).toHaveBeenCalledTimes(1);
      expect(socket.close).not.toHaveBeenCalled();
    });

    it('authenticates when the token arrives on the first subscribe frame', () => {
      const socket = makeSocket();
      gateway.handleConnection(socket, { url: '/ws' });
      socket.fire(JSON.stringify({ type: 'subscribe', runId: RUN_ID, token: TOKEN }));

      gateway.onRunEvent(runEventMsg);

      expect(socket.send).toHaveBeenCalledTimes(1);
      expect(socket.close).not.toHaveBeenCalled();
    });

    it('closes with 4401 and never streams when the subscribe frame lacks the token', () => {
      const socket = makeSocket();
      gateway.handleConnection(socket, { url: '/ws' });
      socket.fire(JSON.stringify({ type: 'subscribe', runId: RUN_ID }));

      expect(socket.close).toHaveBeenCalledWith(4401, expect.any(String));

      gateway.onRunEvent(runEventMsg);
      expect(socket.send).not.toHaveBeenCalled();
    });

    it('closes with 4401 when the subscribe frame carries the wrong token', () => {
      const socket = makeSocket();
      gateway.handleConnection(socket, { url: '/ws?token=wrong' });
      socket.fire(JSON.stringify({ type: 'subscribe', runId: RUN_ID, token: 'also-wrong' }));

      expect(socket.close).toHaveBeenCalledWith(4401, expect.any(String));
      gateway.onRunEvent(runEventMsg);
      expect(socket.send).not.toHaveBeenCalled();
    });

    it('never streams to an unauthenticated socket even on the firehose', () => {
      const unauthed = makeSocket();
      gateway.handleConnection(unauthed, { url: '/ws' });
      // No subscribe frame at all → never authed.

      gateway.onRunEvent(runEventMsg);

      expect(unauthed.send).not.toHaveBeenCalled();
    });

    it('closes an unauthenticated socket after the auth-timeout grace window', () => {
      vi.useFakeTimers();
      try {
        const socket = makeSocket();
        gateway.handleConnection(socket, { url: '/ws' });
        expect(socket.close).not.toHaveBeenCalled();
        vi.advanceTimersByTime(5_000);
        expect(socket.close).toHaveBeenCalledWith(4401, expect.any(String));
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not close a socket that authenticated via the URL token', () => {
      vi.useFakeTimers();
      try {
        const socket = makeSocket();
        gateway.handleConnection(socket, { url: `/ws?token=${TOKEN}` });
        vi.advanceTimersByTime(10_000);
        expect(socket.close).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });
});
