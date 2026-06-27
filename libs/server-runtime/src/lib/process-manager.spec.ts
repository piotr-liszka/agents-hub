import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentEvent, RunResult } from '@agents-hub/shared';
import { ProcessManager } from './process-manager';
import { ClaudeAdapter } from './claude-adapter';
import type { AgentAdapter, RunRequest, SpawnSpec } from './adapter';

// Mock node:child_process.spawn; each test installs behavior via `spawnImpl`.
const spawnMock = vi.fn();
vi.mock('node:child_process', () => ({
  spawn: (...args: unknown[]) => spawnMock(...args),
}));

/** A fake ChildProcess: EventEmitter with stdout/stderr emitters + kill spy. */
class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kill = vi.fn();
  pid: number | undefined = 4242;

  emitStdout(s: string): void {
    this.stdout.emit('data', Buffer.from(s, 'utf8'));
  }
  emitStderr(s: string): void {
    this.stderr.emit('data', Buffer.from(s, 'utf8'));
  }
  /** Simulate the kernel closing the process. */
  close(code: number | null, signal: NodeJS.Signals | null = null): void {
    this.emit('close', code, signal);
  }
}

const req = (over: Partial<RunRequest> = {}): RunRequest => ({
  runId: 'run-1',
  prompt: 'go',
  cwd: '/work/tree',
  binPath: '/usr/bin/claude',
  ...over,
});

/** Start a run and collect the events emitted via onEvent. */
const startRun = (
  pm: ProcessManager,
  adapter: AgentAdapter,
  request: RunRequest,
  opts?: { transformSpec?: (s: SpawnSpec) => SpawnSpec },
): { promise: Promise<{ runId: string; result: RunResult }>; events: AgentEvent[] } => {
  const events: AgentEvent[] = [];
  const promise = pm.start(adapter, request, (e) => events.push(e), opts);
  return { promise, events };
};

/** Narrow the event union to all events of a given kind. */
const byKind = <K extends AgentEvent['kind']>(
  events: AgentEvent[],
  kind: K,
): Extract<AgentEvent, { kind: K }>[] =>
  events.filter((e): e is Extract<AgentEvent, { kind: K }> => e.kind === kind);

beforeEach(() => {
  spawnMock.mockReset();
});

describe('ProcessManager.start — happy path', () => {
  it('parses stdout into events and resolves with a single run_result', async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);

    const pm = new ProcessManager();
    const { promise, events } = startRun(pm, new ClaudeAdapter(), req());

    // Adapter spawned synchronously; the run is now tracked.
    expect(pm.isRunning('run-1')).toBe(true);
    expect(pm.runningCount()).toBe(1);

    child.emitStdout(
      JSON.stringify({ type: 'system', subtype: 'init', session_id: 's1', model: 'opus' }) + '\n',
    );
    child.emitStdout(
      JSON.stringify({ type: 'result', is_error: false, result: 'ok', total_cost_usd: 0.01 }) +
        '\n',
    );
    child.close(0, null);

    const { result } = await promise;
    expect(result).toMatchObject({
      runId: 'run-1',
      status: 'success',
      isError: false,
      costUsd: 0.01,
    });
    expect(events.filter((e) => e.kind === 'run_result')).toHaveLength(1);
    expect(events.find((e) => e.kind === 'run_started')).toMatchObject({ sessionId: 's1' });
    // Run is no longer tracked after close.
    expect(pm.isRunning('run-1')).toBe(false);
    expect(pm.runningCount()).toBe(0);
  });

  it('spawns detached with piped stdout/stderr and ignored stdin', async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const pm = new ProcessManager();
    const { promise } = startRun(pm, new ClaudeAdapter(), req());

    expect(spawnMock).toHaveBeenCalledTimes(1);
    const [, , spawnOpts] = spawnMock.mock.calls[0];
    expect(spawnOpts).toMatchObject({ detached: true, stdio: ['ignore', 'pipe', 'pipe'] });

    child.close(0, null);
    await promise;
  });

  it('classifies stderr into an error event alongside the raw line', async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const pm = new ProcessManager();
    const { promise, events } = startRun(pm, new ClaudeAdapter(), req());

    child.emitStderr('Authentication required\n');
    child.close(1, null);

    await promise;
    expect(events.find((e) => e.kind === 'error')).toMatchObject({
      scope: 'auth',
      recoverable: false,
    });
    expect(events.some((e) => e.kind === 'raw' && e.channel === 'stderr')).toBe(true);
  });

  it('synthesizes exactly one run_result on close when the CLI emitted none', async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const pm = new ProcessManager();
    const { promise, events } = startRun(pm, new ClaudeAdapter(), req());

    child.close(0, null);
    const { result } = await promise;
    expect(result.status).toBe('success');
    expect(events.filter((e) => e.kind === 'run_result')).toHaveLength(1);
  });

  it('flushes a buffered partial stdout line on close', async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const pm = new ProcessManager();
    const { promise, events } = startRun(pm, new ClaudeAdapter(), req());

    // No trailing newline → buffered until flush() runs in the close handler.
    child.emitStdout(JSON.stringify({ type: 'result', is_error: false, result: 'flushed' }));
    child.close(0, null);

    const { result } = await promise;
    expect(result.finalText).toBe('flushed');
    expect(events.filter((e) => e.kind === 'run_result')).toHaveLength(1);
  });
});

describe('ProcessManager.start — spawn failures (resolve, never reject)', () => {
  it('synchronous spawn throw → error event + parser-stamped errorResult', async () => {
    spawnMock.mockImplementation(() => {
      throw new Error('bad cwd');
    });
    const pm = new ProcessManager();
    const { promise, events } = startRun(pm, new ClaudeAdapter(), req());

    const { result } = await promise;
    expect(result).toMatchObject({ runId: 'run-1', status: 'error', isError: true });

    const err = byKind(events, 'error')[0];
    expect(err).toMatchObject({ scope: 'spawn', recoverable: false });
    expect(err.message).toContain('bad cwd');

    const terminal = byKind(events, 'run_result');
    expect(terminal).toHaveLength(1);
    // Both synthetic events ride the parser's monotonic seq sequence (0 then 1).
    expect(err.seq).toBe(0);
    expect(terminal[0].seq).toBe(1);
    // Never tracked, since spawn threw.
    expect(pm.isRunning('run-1')).toBe(false);
  });

  it("asynchronous child.on('error') emits a spawn error, then close synthesizes the result", async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const pm = new ProcessManager();
    const { promise, events } = startRun(pm, new ClaudeAdapter(), req());

    child.emit('error', new Error('ENOENT: spawn claude'));
    // The async error path does NOT settle on its own; close does.
    child.close(1, null);

    const { result } = await promise;
    expect(result).toMatchObject({ status: 'error', isError: true });
    const err = byKind(events, 'error')[0];
    expect(err).toMatchObject({ scope: 'spawn' });
    expect(err.message).toContain('ENOENT');
    expect(events.filter((e) => e.kind === 'run_result')).toHaveLength(1);
  });

  it('settles the promise exactly once (resolve-never-reject) on close', async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const pm = new ProcessManager();
    const { promise } = startRun(pm, new ClaudeAdapter(), req());

    // Real CLI result, then close: the promise resolves with the captured
    // authoritative result and never rejects.
    child.emitStdout(JSON.stringify({ type: 'result', is_error: false, result: 'ok' }) + '\n');
    let rejected = false;
    promise.catch(() => (rejected = true));
    child.close(0, null);

    const { result } = await promise;
    expect(result).toMatchObject({ runId: 'run-1', status: 'success' });
    expect(rejected).toBe(false);
    // The run is untracked exactly once.
    expect(pm.isRunning('run-1')).toBe(false);
  });
});

describe('ProcessManager.cancel — escalation SIGINT → SIGTERM → SIGKILL', () => {
  const realKill = process.kill;

  afterEach(() => {
    process.kill = realKill;
    vi.useRealTimers();
  });

  it('signals the process GROUP (negative pid) and escalates on timers', async () => {
    vi.useFakeTimers();
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);

    const killSpy = vi.fn();
    process.kill = killSpy as unknown as typeof process.kill;

    const pm = new ProcessManager({ sigtermGraceMs: 1000, sigkillGraceMs: 2000 });
    const { promise } = startRun(pm, new ClaudeAdapter(), req());

    pm.cancel('run-1');
    // Immediate SIGINT to the whole group (-pid).
    expect(killSpy).toHaveBeenCalledWith(-4242, 'SIGINT');

    // Still running → SIGTERM after the first grace window.
    vi.advanceTimersByTime(1000);
    expect(killSpy).toHaveBeenCalledWith(-4242, 'SIGTERM');

    // Still running → SIGKILL after the second grace window.
    vi.advanceTimersByTime(2000);
    expect(killSpy).toHaveBeenCalledWith(-4242, 'SIGKILL');

    child.close(null, 'SIGKILL');
    const { result } = await promise;
    expect(result.status).toBe('cancelled');
  });

  it('stops escalating once the process exits', async () => {
    vi.useFakeTimers();
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const killSpy = vi.fn();
    process.kill = killSpy as unknown as typeof process.kill;

    const pm = new ProcessManager({ sigtermGraceMs: 1000, sigkillGraceMs: 2000 });
    const { promise } = startRun(pm, new ClaudeAdapter(), req());

    pm.cancel('run-1');
    expect(killSpy).toHaveBeenCalledWith(-4242, 'SIGINT');

    // Process exits before the SIGTERM grace elapses.
    child.close(null, 'SIGINT');
    await promise;

    killSpy.mockClear();
    vi.advanceTimersByTime(10000);
    // No further signals after exit (timers were cleared on close).
    expect(killSpy).not.toHaveBeenCalled();
  });

  it('falls back to child.kill when the group signal throws', async () => {
    vi.useFakeTimers();
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    process.kill = vi.fn(() => {
      throw new Error('ESRCH');
    }) as unknown as typeof process.kill;

    const pm = new ProcessManager();
    const { promise } = startRun(pm, new ClaudeAdapter(), req());

    pm.cancel('run-1');
    expect(child.kill).toHaveBeenCalledWith('SIGINT');

    child.close(null, 'SIGINT');
    await promise;
  });

  it('cancel() is a no-op for an unknown runId', () => {
    process.kill = vi.fn() as unknown as typeof process.kill;
    const pm = new ProcessManager();
    expect(() => pm.cancel('nope')).not.toThrow();
    expect(process.kill).not.toHaveBeenCalled();
  });

  it('signalGroup no-ops when the child has no pid', async () => {
    const child = new FakeChild();
    child.pid = undefined;
    spawnMock.mockReturnValue(child);
    process.kill = vi.fn() as unknown as typeof process.kill;

    const pm = new ProcessManager();
    const { promise } = startRun(pm, new ClaudeAdapter(), req());
    pm.cancel('run-1');
    expect(process.kill).not.toHaveBeenCalled();
    expect(child.kill).not.toHaveBeenCalled();

    child.close(null, 'SIGINT');
    await promise;
  });
});

describe('ProcessManager — bookkeeping', () => {
  const realKill = process.kill;
  afterEach(() => {
    process.kill = realKill;
  });

  it('cancelAll() cancels every running process', async () => {
    const killSpy = vi.fn();
    process.kill = killSpy as unknown as typeof process.kill;

    const childA = new FakeChild();
    childA.pid = 1;
    const childB = new FakeChild();
    childB.pid = 2;
    spawnMock.mockReturnValueOnce(childA).mockReturnValueOnce(childB);

    const pm = new ProcessManager();
    const a = startRun(pm, new ClaudeAdapter(), req({ runId: 'a' }));
    const b = startRun(pm, new ClaudeAdapter(), req({ runId: 'b' }));
    expect(pm.runningCount()).toBe(2);

    pm.cancelAll();
    expect(killSpy).toHaveBeenCalledWith(-1, 'SIGINT');
    expect(killSpy).toHaveBeenCalledWith(-2, 'SIGINT');

    childA.close(null, 'SIGINT');
    childB.close(null, 'SIGINT');
    await Promise.all([a.promise, b.promise]);
    expect(pm.runningCount()).toBe(0);
  });
});

describe('ProcessManager — transformSpec hook', () => {
  it('spawns the transformed spec (used by the docker executor)', async () => {
    const child = new FakeChild();
    spawnMock.mockReturnValue(child);
    const pm = new ProcessManager();

    const transformSpec = vi.fn(
      (s: SpawnSpec): SpawnSpec => ({
        ...s,
        cmd: 'docker',
        args: ['run', '--rm', '-i', 'img', ...s.args],
      }),
    );

    const { promise } = startRun(pm, new ClaudeAdapter(), req(), { transformSpec });

    expect(transformSpec).toHaveBeenCalledTimes(1);
    const [cmd, args] = spawnMock.mock.calls[0];
    expect(cmd).toBe('docker');
    expect(args.slice(0, 4)).toEqual(['run', '--rm', '-i', 'img']);

    child.close(0, null);
    await promise;
  });
});
