import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import { OnGatewayConnection, OnGatewayDisconnect, WebSocketGateway } from '@nestjs/websockets';
import { tokenMatches } from '@agents-hub/server-auth';
import {
  RUN_EVENT,
  RUN_STATUS,
  WORKFLOW_STATUS,
  type RunEventBusMessage,
  type RunStatusBusMessage,
  type WorkflowStatusBusMessage,
} from '@agents-hub/shared';
import type { Run, WorkflowRun } from '@agents-hub/server-database';

/**
 * Minimal structural view of a `ws` WebSocket — enough to send and listen
 * without taking a hard type dependency on the `ws` package in the gateway.
 */
interface WsSocket {
  send(data: string): void;
  on(event: 'message' | 'close' | 'error', listener: (arg?: unknown) => void): void;
  close(code?: number, reason?: string): void;
  readyState: number;
}

/**
 * Minimal structural view of the upgrade request handed to the gateway as the
 * second `connection`-event argument (Node's `http.IncomingMessage`).
 */
interface ConnectionRequest {
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
}

/** Outbound frame: a run event relayed live to subscribers. */
interface RunEventFrame {
  channel: typeof RUN_EVENT;
  runId: string;
  event: RunEventBusMessage['event'];
}

/** Outbound frame: a run status change relayed live to subscribers. */
interface RunStatusFrame {
  channel: typeof RUN_STATUS;
  runId: string;
  data: {
    status: RunStatusBusMessage<Run>['status'];
    run: RunStatusBusMessage<Run>['run'];
  };
}

/** Outbound frame: a workflow run status change relayed live to subscribers. */
interface WorkflowStatusFrame {
  channel: typeof WORKFLOW_STATUS;
  workflowRunId: string;
  data: {
    status: WorkflowStatusBusMessage<WorkflowRun>['status'];
    workflowRun: WorkflowStatusBusMessage<WorkflowRun>['workflowRun'];
  };
}

/** Inbound client message: subscribe/unsubscribe to a run id (or '*'). */
interface ClientMessage {
  type: 'subscribe' | 'unsubscribe';
  runId: string;
  /** Optional token, accepted on the first `subscribe` frame (tunnel/server mode). */
  token?: string;
}

const WS_OPEN = 1;

/** WS close code used when the local access token is missing/invalid. */
const WS_UNAUTHORIZED = 4401;

/**
 * Grace period (server mode) for a freshly-connected socket to present a valid
 * token before it is closed. Stops unauthenticated sockets from lingering and
 * exhausting connections over a tunnel.
 */
const WS_AUTH_TIMEOUT_MS = 5_000;

/**
 * Realtime fan-out gateway over the `ws` platform at `/ws`.
 *
 * Protocol: client connects to ws://host:port/ws and sends
 *   { "type": "subscribe", "runId": "<id>" }   // a specific run
 *   { "type": "subscribe", "runId": "*" }       // firehose: all runs
 * The server pushes frames `{ channel, runId, event|data }` for matching runs.
 *
 * Auth (mirrors GuestAuthGuard for REST): on pure loopback, `LOCAL_ACCESS_TOKEN`
 * is unset and every connection is open. When it IS set (tunnel/server mode),
 * the gateway requires the token — gateways bypass the HTTP APP_GUARD, so this
 * check is enforced here. The token may arrive on the connection URL query
 * (`?token=...`) or on the first `subscribe` frame (`{ type, runId, token }`).
 * A connection that subscribes without a valid token is closed with code 4401
 * and never streams.
 */
@WebSocketGateway({ path: '/ws' })
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(RealtimeGateway.name);

  /** Per-socket set of subscribed run ids ('*' = firehose). */
  private readonly subscriptions = new Map<WsSocket, Set<string>>();

  /** Sockets that have proven the local access token (server mode only). */
  private readonly authed = new Set<WsSocket>();

  /** Pending auth-timeout timers for not-yet-authenticated sockets. */
  private readonly authTimers = new Map<WsSocket, ReturnType<typeof setTimeout>>();

  constructor(private readonly config: ConfigService) {}

  /** The configured local access token (server/tunnel mode), if any. */
  private get requiredToken(): string | undefined {
    return this.config.get<string>('LOCAL_ACCESS_TOKEN');
  }

  handleConnection(client: WsSocket, request?: ConnectionRequest): void {
    this.subscriptions.set(client, new Set());
    client.on('message', (raw?: unknown) => this.onMessage(client, raw));
    client.on('error', () => this.cleanup(client));

    const required = this.requiredToken;
    if (!required) {
      // Pure loopback default: open, exactly as before.
      this.markAuthed(client);
      return;
    }
    // Server mode: accept a token on the connection query string up-front so
    // browser clients (which can't set headers) can authenticate via `?token=`.
    if (tokenMatches(this.tokenFromUrl(request?.url), required)) {
      this.markAuthed(client);
      return;
    }
    // Otherwise stay unauthed and wait for the token on the first subscribe
    // frame; an unauthed subscribe is rejected in onMessage(). Close the socket
    // if it hasn't authenticated within the grace window so unauthenticated
    // connections can't pile up.
    const timer = setTimeout(() => {
      if (!this.authed.has(client)) {
        client.close(WS_UNAUTHORIZED, 'Authentication timeout');
        this.cleanup(client);
      }
    }, WS_AUTH_TIMEOUT_MS);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    this.authTimers.set(client, timer);
  }

  handleDisconnect(client: WsSocket): void {
    this.cleanup(client);
  }

  /** Mark a socket authenticated and clear any pending auth-timeout timer. */
  private markAuthed(client: WsSocket): void {
    this.authed.add(client);
    this.clearAuthTimer(client);
  }

  private clearAuthTimer(client: WsSocket): void {
    const timer = this.authTimers.get(client);
    if (timer) {
      clearTimeout(timer);
      this.authTimers.delete(client);
    }
  }

  private cleanup(client: WsSocket): void {
    this.subscriptions.delete(client);
    this.authed.delete(client);
    this.clearAuthTimer(client);
  }

  private onMessage(client: WsSocket, raw?: unknown): void {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(String(raw)) as ClientMessage;
    } catch {
      return; // ignore malformed frames
    }
    const subs = this.subscriptions.get(client);
    if (!subs || typeof msg?.runId !== 'string') {
      return;
    }

    // Server mode: a still-unauthed socket may present the token on this frame.
    const required = this.requiredToken;
    if (required && !this.authed.has(client)) {
      if (tokenMatches(msg.token, required)) {
        this.markAuthed(client);
      } else {
        client.close(WS_UNAUTHORIZED, 'Invalid local access token');
        this.cleanup(client);
        return;
      }
    }

    if (msg.type === 'subscribe') {
      subs.add(msg.runId);
    } else if (msg.type === 'unsubscribe') {
      subs.delete(msg.runId);
    }
  }

  /** Extract the `token` query param from a WS upgrade request URL. */
  private tokenFromUrl(url?: string): string | undefined {
    if (!url) {
      return undefined;
    }
    try {
      // url is request-relative (e.g. '/ws?token=x'); base is irrelevant.
      const token = new URL(url, 'ws://localhost').searchParams.get('token');
      return token ?? undefined;
    } catch {
      return undefined;
    }
  }

  @OnEvent(RUN_EVENT)
  onRunEvent(payload: RunEventBusMessage): void {
    this.broadcast(payload.runId, {
      channel: RUN_EVENT,
      runId: payload.runId,
      event: payload.event,
    });
  }

  @OnEvent(RUN_STATUS)
  onRunStatus(payload: RunStatusBusMessage<Run>): void {
    this.broadcast(payload.runId, {
      channel: RUN_STATUS,
      runId: payload.runId,
      data: { status: payload.status, run: payload.run },
    });
  }

  @OnEvent(WORKFLOW_STATUS)
  onWorkflowStatus(payload: WorkflowStatusBusMessage<WorkflowRun>): void {
    // Keyed by the workflow run id; clients subscribe to it (or '*').
    this.broadcast(payload.workflowRunId, {
      channel: WORKFLOW_STATUS,
      workflowRunId: payload.workflowRunId,
      data: { status: payload.status, workflowRun: payload.workflowRun },
    });
  }

  /** Send a frame to every socket subscribed to `runId` (or the firehose). */
  private broadcast(
    runId: string,
    frame: RunEventFrame | RunStatusFrame | WorkflowStatusFrame,
  ): void {
    const data = JSON.stringify(frame);
    for (const [socket, subs] of this.subscriptions) {
      if (!this.authed.has(socket)) {
        continue; // never stream to an unauthenticated socket (server mode)
      }
      if ((subs.has(runId) || subs.has('*')) && socket.readyState === WS_OPEN) {
        try {
          socket.send(data);
        } catch (err) {
          const m = err instanceof Error ? err.message : String(err);
          this.logger.warn(`Failed to push to a subscriber: ${m}`);
        }
      }
    }
  }
}
