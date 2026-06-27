import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentEvent } from '@agents-hub/shared';
import { RunsService, type StreamHandlers } from './runs.service';

/** Build a minimal AgentEvent with a given kind/seq for transcript/dedup tests. */
function ev(seq: number, extra: Partial<AgentEvent> = {}): AgentEvent {
  return {
    runId: 'r1',
    cli: 'claude',
    ts: 1000 + seq,
    seq,
    kind: 'assistant_delta',
    text: `t${seq}`,
    ...extra,
  } as AgentEvent;
}

/**
 * A controllable fake WebSocket installed on the global. Tests drive lifecycle
 * (open/message/close/error) by hand and assert on what the service sent.
 */
class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  closed = false;
  private listeners: Record<string, ((ev: unknown) => void)[]> = {};

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type: string, fn: (ev: unknown) => void): void {
    (this.listeners[type] ??= []).push(fn);
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closed = true;
    this.readyState = FakeWebSocket.CLOSED;
  }

  // --- test drivers ---
  emitOpen(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.fire('open', {});
  }
  emitMessage(payload: unknown): void {
    this.fire('message', { data: JSON.stringify(payload) });
  }
  emitRawMessage(data: string): void {
    this.fire('message', { data });
  }
  emitError(): void {
    this.fire('error', {});
  }
  emitClose(): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.fire('close', {});
  }
  private fire(type: string, ev: unknown): void {
    for (const fn of this.listeners[type] ?? []) {
      fn(ev);
    }
  }
}

/** The most recently constructed fake socket (the one the service is using). */
function lastWs(): FakeWebSocket {
  const ws = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
  if (!ws) {
    throw new Error('no WebSocket was constructed');
  }
  return ws;
}

describe('RunsService', () => {
  let service: RunsService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(RunsService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  describe('list()', () => {
    it('sends no params for an empty query', () => {
      service.list().subscribe();
      const req = httpMock.expectOne((r) => r.url === '/api/runs');
      expect(req.request.method).toBe('GET');
      expect(req.request.params.keys()).toEqual([]);
      req.flush({ items: [], total: 0 });
    });

    it('serializes status/projectId/backendId/limit/offset', () => {
      service
        .list({
          status: 'running',
          projectId: 'p1',
          backendId: 'b1',
          limit: 25,
          offset: 50,
        })
        .subscribe();
      const req = httpMock.expectOne((r) => r.url === '/api/runs');
      expect(req.request.params.get('status')).toBe('running');
      expect(req.request.params.get('projectId')).toBe('p1');
      expect(req.request.params.get('backendId')).toBe('b1');
      expect(req.request.params.get('limit')).toBe('25');
      expect(req.request.params.get('offset')).toBe('50');
      req.flush({ items: [], total: 0 });
    });

    it('includes offset=0 (it is defined, not omitted)', () => {
      service.list({ offset: 0 }).subscribe();
      const req = httpMock.expectOne((r) => r.url === '/api/runs');
      expect(req.request.params.get('offset')).toBe('0');
      req.flush({ items: [], total: 0 });
    });
  });

  it('get() encodes the id', () => {
    service.get('a/b').subscribe();
    const req = httpMock.expectOne('/api/runs/a%2Fb');
    expect(req.request.method).toBe('GET');
    req.flush({});
  });

  it('launch() POSTs the body', () => {
    const body = { projectId: 'p1', backendId: 'b1', prompt: 'go' };
    service.launch(body).subscribe();
    const req = httpMock.expectOne('/api/runs');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual(body);
    req.flush({});
  });

  it.each([
    ['cancel', 'cancel'],
    ['approve', 'approve'],
    ['reject', 'reject'],
  ] as const)('%s() POSTs to the action endpoint', (method, verb) => {
    service[method]('r1').subscribe();
    const req = httpMock.expectOne(`/api/runs/r1/${verb}`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({});
    req.flush({});
  });

  it('approve(force) adds the force=true query param', () => {
    service.approve('r1', true).subscribe();
    const req = httpMock.expectOne(
      (r) => r.url === '/api/runs/r1/approve' && r.params.get('force') === 'true',
    );
    expect(req.request.method).toBe('POST');
    req.flush({});
  });

  describe('getEvents()', () => {
    it('omits afterSeq when undefined', () => {
      service.getEvents('r1').subscribe();
      const req = httpMock.expectOne((r) => r.url === '/api/runs/r1/events');
      expect(req.request.params.has('afterSeq')).toBe(false);
      req.flush([]);
    });

    it('sends afterSeq when provided (including 0)', () => {
      service.getEvents('r1', 0).subscribe();
      const req = httpMock.expectOne((r) => r.url === '/api/runs/r1/events');
      expect(req.request.params.get('afterSeq')).toBe('0');
      req.flush([]);
    });
  });

  it('getDiff() GETs the diff endpoint', () => {
    service.getDiff('r1').subscribe();
    const req = httpMock.expectOne('/api/runs/r1/diff');
    expect(req.request.method).toBe('GET');
    req.flush({ patch: '' });
  });

  // ---- streamRun: terminal (no socket) ----

  describe('streamRun() — terminal run', () => {
    it('replays persisted events once and never opens a socket', () => {
      const events: AgentEvent[] = [];
      const onClose = vi.fn();
      const stream = service.streamRun('r1', 'succeeded', {
        onEvent: (e) => events.push(e),
        onClose,
      });

      const req = httpMock.expectOne((r) => r.url === '/api/runs/r1/events');
      expect(req.request.params.has('afterSeq')).toBe(false);
      req.flush([
        { seq: 0, payload: ev(0) },
        { seq: 1, payload: ev(1) },
      ]);

      expect(events.map((e) => e.seq)).toEqual([0, 1]);
      expect(onClose).toHaveBeenCalledWith({ canReconnect: false });
      stream.close();
      stream.reconnect();
    });
  });

  // ---- streamRun: live socket, dedup, reconnect budget ----

  describe('streamRun() — live run', () => {
    let realWs: typeof WebSocket;

    beforeEach(() => {
      FakeWebSocket.instances = [];
      realWs = globalThis.WebSocket;
      vi.stubGlobal('WebSocket', FakeWebSocket);
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.stubGlobal('WebSocket', realWs);
    });

    function startLive(handlers: Partial<StreamHandlers> = {}) {
      const events: AgentEvent[] = [];
      const stream = service.streamRun('r1', 'running', {
        onEvent: (e) => events.push(e),
        ...handlers,
      });
      const ws = lastWs();
      return { events, stream, ws };
    }

    it('subscribes on open and replays from /events (no afterSeq first time)', () => {
      const onOpen = vi.fn();
      const { ws } = startLive({ onOpen });
      ws.emitOpen();

      expect(JSON.parse(ws.sent[0])).toEqual({ type: 'subscribe', runId: 'r1' });
      expect(onOpen).toHaveBeenCalledOnce();
      const req = httpMock.expectOne((r) => r.url === '/api/runs/r1/events');
      expect(req.request.params.has('afterSeq')).toBe(false);
      req.flush([]);
    });

    it('dedups replayed-then-live events by seq and preserves order', () => {
      const { events, ws } = startLive();
      ws.emitOpen();

      // Replay history: seq 0,1,2.
      const req = httpMock.expectOne((r) => r.url === '/api/runs/r1/events');
      req.flush([{ payload: ev(0) }, { payload: ev(1) }, { payload: ev(2) }]);

      // Live frames: seq 1 (dup) and 2 (dup) must be dropped; 3 delivered.
      ws.emitMessage({ channel: 'run.event', runId: 'r1', event: ev(1) });
      ws.emitMessage({ channel: 'run.event', runId: 'r1', event: ev(2) });
      ws.emitMessage({ channel: 'run.event', runId: 'r1', event: ev(3) });

      expect(events.map((e) => e.seq)).toEqual([0, 1, 2, 3]);
    });

    it('backfills with afterSeq=lastSeq on reconnect (replay gap fill)', () => {
      const { events, ws } = startLive();
      ws.emitOpen();
      httpMock
        .expectOne((r) => r.url === '/api/runs/r1/events')
        .flush([{ payload: ev(0) }, { payload: ev(1) }]);
      ws.emitMessage({ channel: 'run.event', runId: 'r1', event: ev(2) });

      // Socket drops → auto-reconnect after backoff.
      ws.emitClose();
      vi.advanceTimersByTime(750);
      const ws2 = lastWs();
      expect(ws2).not.toBe(ws);
      ws2.emitOpen();

      // Backfill now requests events after the highest delivered seq (2).
      const req = httpMock.expectOne((r) => r.url === '/api/runs/r1/events');
      expect(req.request.params.get('afterSeq')).toBe('2');
      // Server returns 2 (dup) + 3 (new). Only 3 should be delivered.
      req.flush([{ payload: ev(2) }, { payload: ev(3) }]);

      expect(events.map((e) => e.seq)).toEqual([0, 1, 2, 3]);
    });

    it('ignores frames for a different runId and non-JSON frames', () => {
      const onStatus = vi.fn();
      const { events, ws } = startLive({ onStatus });
      ws.emitOpen();
      httpMock.expectOne((r) => r.url === '/api/runs/r1/events').flush([]);

      ws.emitRawMessage('not json');
      ws.emitMessage({ channel: 'run.event', runId: 'other', event: ev(5) });
      ws.emitMessage({ channel: 'run.status', runId: 'other', data: {} });

      expect(events).toEqual([]);
      expect(onStatus).not.toHaveBeenCalled();
    });

    it('routes run.status frames to onStatus', () => {
      const onStatus = vi.fn();
      const { ws } = startLive({ onStatus });
      ws.emitOpen();
      httpMock.expectOne((r) => r.url === '/api/runs/r1/events').flush([]);

      const update = { status: 'succeeded', run: { id: 'r1' } };
      ws.emitMessage({ channel: 'run.status', runId: 'r1', data: update });
      expect(onStatus).toHaveBeenCalledWith(update);
    });

    it('caps automatic reconnects at MAX_RECONNECTS then offers manual reconnect', () => {
      const onClose = vi.fn();
      const { ws } = startLive({ onClose });
      ws.emitOpen();
      httpMock.expectOne((r) => r.url === '/api/runs/r1/events').flush([]);

      // Drive 5 auto-reconnects (linear backoff 750,1500,…). Each new socket
      // opens then closes again; the replay GET is flushed each open.
      let current = ws;
      for (let attempt = 1; attempt <= 5; attempt++) {
        current.emitClose();
        vi.advanceTimersByTime(750 * attempt);
        current = lastWs();
        current.emitOpen();
        httpMock.expectOne((r) => r.url === '/api/runs/r1/events').flush([]);
      }
      // 6th close exhausts the budget → manual reconnect surfaced.
      current.emitClose();
      expect(onClose).toHaveBeenCalledWith({ canReconnect: true });
      // 1 original + 5 reconnect sockets.
      expect(FakeWebSocket.instances.length).toBe(6);
    });

    it('reconnect() resets the retry budget and re-opens', () => {
      const onClose = vi.fn();
      const { ws, stream } = startLive({ onClose });
      ws.emitOpen();
      httpMock.expectOne((r) => r.url === '/api/runs/r1/events').flush([]);

      // Exhaust auto budget.
      let current = ws;
      for (let attempt = 1; attempt <= 5; attempt++) {
        current.emitClose();
        vi.advanceTimersByTime(750 * attempt);
        current = lastWs();
        current.emitOpen();
        httpMock.expectOne((r) => r.url === '/api/runs/r1/events').flush([]);
      }
      current.emitClose();
      expect(onClose).toHaveBeenLastCalledWith({ canReconnect: true });

      const before = FakeWebSocket.instances.length;
      stream.reconnect();
      expect(FakeWebSocket.instances.length).toBe(before + 1);
      // Budget restored: a fresh close schedules another auto-reconnect.
      const fresh = lastWs();
      fresh.emitOpen();
      httpMock.expectOne((r) => r.url === '/api/runs/r1/events').flush([]);
      fresh.emitClose();
      vi.advanceTimersByTime(750);
      expect(FakeWebSocket.instances.length).toBe(before + 2);
    });

    it('close() stops auto-reconnect on subsequent socket close', () => {
      const { ws, stream } = startLive();
      ws.emitOpen();
      httpMock.expectOne((r) => r.url === '/api/runs/r1/events').flush([]);

      const before = FakeWebSocket.instances.length;
      stream.close();
      expect(ws.closed).toBe(true);
      ws.emitClose();
      vi.advanceTimersByTime(5000);
      expect(FakeWebSocket.instances.length).toBe(before);
    });

    it('surfaces replay errors via onError without tearing the stream down', () => {
      const onError = vi.fn();
      const { ws } = startLive({ onError });
      ws.emitOpen();
      httpMock
        .expectOne((r) => r.url === '/api/runs/r1/events')
        .error(new ProgressEvent('boom'), { status: 500, statusText: 'err' });
      expect(onError).toHaveBeenCalledOnce();
      expect(onError.mock.calls[0][0]).toContain('Failed to replay events');
    });

    it('reports onError on a transport error event', () => {
      const onError = vi.fn();
      const { ws } = startLive({ onError });
      ws.emitOpen();
      httpMock.expectOne((r) => r.url === '/api/runs/r1/events').flush([]);
      ws.emitError();
      expect(onError).toHaveBeenCalledWith('WebSocket error');
    });
  });
});
