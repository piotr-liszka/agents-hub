import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import type { AgentEvent, RunMediaItem, RunStatus } from '@agents-hub/shared';
import type {
  LaunchRunRequest,
  Run,
  RunDiff,
  RunEventRecord,
  RunListQuery,
  RunListResponse,
} from './run.dto';
import { TERMINAL_STATUSES } from './run.dto';

/** Status push frame: `{ channel:'run.status', runId, data:{ status, run } }`. */
export interface RunStatusUpdate {
  status: RunStatus;
  run: Run;
}

/** Handlers a caller passes to {@link RunsService.streamRun}. */
export interface StreamHandlers {
  /** A live agent event (already deduped by seq, history replayed first). */
  onEvent: (event: AgentEvent) => void;
  /** A run-status change frame. */
  onStatus?: (update: RunStatusUpdate) => void;
  /** Connection opened or re-opened. */
  onOpen?: () => void;
  /**
   * Connection closed for good (auto-reconnects exhausted, or a terminal run
   * that never opened a socket). `canReconnect` is true when the caller may
   * offer a manual reconnect affordance.
   */
  onClose?: (info: { canReconnect: boolean }) => void;
  /** A transport / replay error (non-fatal; the stream may still recover). */
  onError?: (message: string) => void;
}

/** A live stream you can tear down or manually reconnect. */
export interface RunStream {
  close: () => void;
  /** Re-open after a permanent close (resets the retry budget). */
  reconnect: () => void;
}

interface RunEventFrame {
  channel: 'run.event';
  runId: string;
  event: AgentEvent;
}
interface RunStatusFrame {
  channel: 'run.status';
  runId: string;
  data: RunStatusUpdate;
}
type ServerFrame = RunEventFrame | RunStatusFrame;

/** Max automatic reconnect attempts before surfacing a manual affordance. */
const MAX_RECONNECTS = 5;

/**
 * Run launch / list / detail / stream HTTP + WebSocket client. Lives in the
 * util layer so the dashboard feature (and any future feature) can drive runs
 * without a feature→feature dependency.
 */
@Injectable({ providedIn: 'root' })
export class RunsService {
  private readonly http = inject(HttpClient);

  list(query: RunListQuery = {}): Observable<RunListResponse> {
    let params = new HttpParams();
    if (query.status) {
      params = params.set('status', query.status);
    }
    if (query.projectId) {
      params = params.set('projectId', query.projectId);
    }
    if (query.backendId) {
      params = params.set('backendId', query.backendId);
    }
    if (query.limit !== undefined) {
      params = params.set('limit', String(query.limit));
    }
    if (query.offset !== undefined) {
      params = params.set('offset', String(query.offset));
    }
    return this.http.get<RunListResponse>('/api/runs', { params });
  }

  get(id: string): Observable<Run> {
    return this.http.get<Run>(`/api/runs/${encodeURIComponent(id)}`);
  }

  launch(body: LaunchRunRequest): Observable<Run> {
    return this.http.post<Run>('/api/runs', body);
  }

  getEvents(id: string, afterSeq?: number): Observable<RunEventRecord[]> {
    let params = new HttpParams();
    if (afterSeq !== undefined) {
      params = params.set('afterSeq', String(afterSeq));
    }
    return this.http.get<RunEventRecord[]>(`/api/runs/${encodeURIComponent(id)}/events`, {
      params,
    });
  }

  getDiff(id: string): Observable<RunDiff> {
    return this.http.get<RunDiff>(`/api/runs/${encodeURIComponent(id)}/diff`);
  }

  /** Recorded review media (video + screenshots) for a run; [] when none. */
  getMedia(id: string): Observable<RunMediaItem[]> {
    return this.http.get<RunMediaItem[]>(`/api/runs/${encodeURIComponent(id)}/media`);
  }

  cancel(id: string): Observable<Run> {
    return this.action(id, 'cancel');
  }
  /**
   * Approve a reviewed run and merge. When the merge gate fails the server
   * responds 422; pass `force` to merge anyway (bypassing the gate).
   */
  approve(id: string, force = false): Observable<Run> {
    let params = new HttpParams();
    if (force) {
      params = params.set('force', 'true');
    }
    return this.http.post<Run>(`/api/runs/${encodeURIComponent(id)}/approve`, {}, { params });
  }
  reject(id: string): Observable<Run> {
    return this.action(id, 'reject');
  }
  /** Approve a two-step run's plan + spec; kicks off the implement phase. */
  approvePlan(id: string): Observable<Run> {
    return this.action(id, 'approve-plan');
  }
  /** Reject a two-step run's plan; discards the worktree. */
  rejectPlan(id: string): Observable<Run> {
    return this.action(id, 'reject-plan');
  }
  private action(
    id: string,
    verb: 'cancel' | 'reject' | 'approve-plan' | 'reject-plan',
  ): Observable<Run> {
    return this.http.post<Run>(`/api/runs/${encodeURIComponent(id)}/${verb}`, {});
  }

  /**
   * Stream a run's events.
   *
   * For a TERMINAL run we just replay persisted events once via
   * `GET /events` — there is nothing live to receive, so no socket is opened.
   *
   * For an active run we replay-then-live: on open (and on each reconnect) we
   * backfill persisted events with `seq > lastSeq`, then accept live frames.
   * Every event — historical or live — is deduped by `seq`, so refreshing
   * mid-run shows full history then continues seamlessly. The socket
   * auto-reconnects up to {@link MAX_RECONNECTS} times with linear backoff;
   * after that `onClose({ canReconnect: true })` lets the caller offer a manual
   * reconnect instead of going silently stale.
   *
   * @param currentStatus  The run's status at stream start (decides terminal).
   */
  streamRun(runId: string, currentStatus: RunStatus, handlers: StreamHandlers): RunStream {
    let socket: WebSocket | null = null;
    let closedByCaller = false;
    let reconnectsLeft = MAX_RECONNECTS;
    /** Highest seq we've delivered to the caller (-1 = nothing yet). */
    let lastSeq = -1;

    const deliver = (event: AgentEvent): void => {
      if (typeof event?.seq === 'number') {
        if (event.seq <= lastSeq) {
          return; // duplicate / out-of-order replay
        }
        lastSeq = event.seq;
      }
      handlers.onEvent(event);
    };

    const replayThenLive = (): void => {
      // Backfill persisted events with seq > lastSeq, then accept live frames.
      this.getEvents(runId, lastSeq >= 0 ? lastSeq : undefined).subscribe({
        next: (records) => {
          for (const rec of records) {
            deliver(rec.payload);
          }
        },
        error: (err: unknown) => {
          handlers.onError?.(
            `Failed to replay events: ${err instanceof Error ? err.message : String(err)}`,
          );
        },
      });
    };

    // Terminal run: one-shot replay, no socket.
    if (TERMINAL_STATUSES.has(currentStatus)) {
      replayThenLive();
      handlers.onClose?.({ canReconnect: false });
      return { close: () => undefined, reconnect: () => undefined };
    }

    const connect = (): void => {
      if (closedByCaller) {
        return;
      }
      // Derive scheme from the page protocol so https pages use wss.
      const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
      const url = `${scheme}://${location.host}/ws`;
      let ws: WebSocket;
      try {
        ws = new WebSocket(url);
      } catch (err) {
        handlers.onError?.(
          `WebSocket connect failed: ${err instanceof Error ? err.message : String(err)}`,
        );
        handlers.onClose?.({ canReconnect: true });
        return;
      }
      socket = ws;

      ws.addEventListener('open', () => {
        ws.send(JSON.stringify({ type: 'subscribe', runId }));
        handlers.onOpen?.();
        replayThenLive();
      });

      ws.addEventListener('message', (ev: MessageEvent) => {
        let frame: ServerFrame;
        try {
          frame = JSON.parse(String(ev.data)) as ServerFrame;
        } catch {
          return;
        }
        if (frame.channel === 'run.event' && frame.runId === runId) {
          deliver(frame.event);
        } else if (frame.channel === 'run.status' && frame.runId === runId) {
          handlers.onStatus?.(frame.data);
        }
      });

      ws.addEventListener('error', () => {
        handlers.onError?.('WebSocket error');
      });

      ws.addEventListener('close', () => {
        if (closedByCaller) {
          return;
        }
        if (reconnectsLeft > 0) {
          // Linear backoff (750ms, 1500ms, …); replay backfills the gap.
          const attempt = MAX_RECONNECTS - reconnectsLeft + 1;
          reconnectsLeft -= 1;
          setTimeout(() => connect(), 750 * attempt);
        } else {
          handlers.onClose?.({ canReconnect: true });
        }
      });
    };

    connect();

    return {
      close: () => {
        closedByCaller = true;
        if (socket && socket.readyState <= WebSocket.OPEN) {
          try {
            socket.close();
          } catch {
            /* already closing */
          }
        }
        socket = null;
      },
      reconnect: () => {
        if (closedByCaller) {
          return;
        }
        reconnectsLeft = MAX_RECONNECTS;
        connect();
      },
    };
  }
}
