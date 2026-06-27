import { BadRequestException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// --- module mocks --------------------------------------------------------
// fs/promises: capture writes/appends without touching disk.
const fsp = {
  appendFile: vi.fn(async () => undefined),
  mkdir: vi.fn(async () => undefined),
  readFile: vi.fn(async () => ''),
  writeFile: vi.fn(async () => undefined),
};
vi.mock('node:fs/promises', () => ({
  appendFile: (...a: unknown[]) => fsp.appendFile(...(a as [])),
  mkdir: (...a: unknown[]) => fsp.mkdir(...(a as [])),
  readFile: (...a: unknown[]) => fsp.readFile(...(a as [])),
  writeFile: (...a: unknown[]) => fsp.writeFile(...(a as [])),
}));

const existsSyncMock = vi.fn(() => false);
vi.mock('node:fs', () => ({
  existsSync: (...a: unknown[]) => existsSyncMock(...(a as [])),
}));

import type { AgentEvent, RunResult } from '@agents-hub/shared';
import { RunService } from './run.service';

/** A throwaway repo mock: create() echoes input, save() echoes back. */
function repoMock() {
  return {
    findOne: vi.fn(),
    find: vi.fn(),
    save: vi.fn(async (e: unknown) => e),
    create: vi.fn((e: unknown) => e),
    createQueryBuilder: vi.fn(),
  };
}

/**
 * A repo mock for the `runs` table that assigns a stable id on create (the real
 * entity gets one from the DB) and records a status snapshot at every save —
 * the service mutates the run object in place, so reading `.status` off the live
 * object after the fact only ever shows the terminal value.
 */
function runsRepoMock() {
  const statusAtSave: string[] = [];
  const repo = {
    findOne: vi.fn(),
    find: vi.fn(),
    create: vi.fn((e: { id?: string }) => ({ id: 'run1', ...e })),
    save: vi.fn(async (e: { status?: string }) => {
      statusAtSave.push(e.status ?? '');
      return e;
    }),
    createQueryBuilder: vi.fn(),
    statusAtSave,
  };
  return repo;
}

interface Deps {
  runs: ReturnType<typeof runsRepoMock>;
  events: ReturnType<typeof repoMock>;
  artifacts: ReturnType<typeof repoMock>;
  projects: ReturnType<typeof repoMock>;
  profiles: ReturnType<typeof repoMock>;
  registry: { getAdapter: ReturnType<typeof vi.fn> };
  processes: { start: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> };
  worktrees: {
    create: ReturnType<typeof vi.fn>;
    diff: ReturnType<typeof vi.fn>;
  };
  support: {
    requireSettings: ReturnType<typeof vi.fn>;
    requireProject: ReturnType<typeof vi.fn>;
    requireBackend: ReturnType<typeof vi.fn>;
    resolveBackend: ReturnType<typeof vi.fn>;
    findBackendsByIds: ReturnType<typeof vi.fn>;
  };
  mergeGate: { evaluateGate: ReturnType<typeof vi.fn> };
  review: { reviewMerge: ReturnType<typeof vi.fn>; reviewDiscard: ReturnType<typeof vi.fn> };
  skills: { inject: ReturnType<typeof vi.fn>; cleanup: ReturnType<typeof vi.fn> };
  concurrency: { acquire: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
  config: { get: ReturnType<typeof vi.fn> };
  bus: { emit: ReturnType<typeof vi.fn> };
  recording: { recordRun: ReturnType<typeof vi.fn> };
}

const SETTINGS = {
  runsRoot: '/runs',
  worktreesRoot: '/wts',
  isolationMode: 'worktree',
  maxWallClockSec: 1800,
  maxCostUsd: 5,
  mergeGate: { runTests: false, denyGlobs: [] },
};

const PROJECT = { id: 'p1', name: 'Proj', absPath: '/repo', defaultBranch: 'main', detected: {} };
const BACKEND = {
  id: 'b1',
  kind: 'claude',
  binPath: '/usr/bin/claude',
  defaultModel: 'sonnet',
  extraArgs: [],
  capabilities: null,
};

function makeService(): { service: RunService; deps: Deps } {
  const deps: Deps = {
    runs: runsRepoMock(),
    events: repoMock(),
    artifacts: repoMock(),
    projects: repoMock(),
    profiles: repoMock(),
    registry: { getAdapter: vi.fn(() => ({ kind: 'claude' })) },
    processes: { start: vi.fn(), cancel: vi.fn() },
    worktrees: { create: vi.fn(), diff: vi.fn() },
    support: {
      requireSettings: vi.fn(async () => ({ ...SETTINGS })),
      requireProject: vi.fn(async () => ({ ...PROJECT })),
      requireBackend: vi.fn(async () => ({ ...BACKEND })),
      resolveBackend: vi.fn(async () => ({ ...BACKEND })),
      findBackendsByIds: vi.fn(async () => []),
    },
    mergeGate: { evaluateGate: vi.fn() },
    review: { reviewMerge: vi.fn(), reviewDiscard: vi.fn() },
    skills: {
      inject: vi.fn(async () => []),
      cleanup: vi.fn(async () => undefined),
    },
    concurrency: {
      acquire: vi.fn(async () => ({ waited: false })),
      release: vi.fn(async () => undefined),
    },
    config: { get: vi.fn(() => undefined) },
    bus: { emit: vi.fn() },
    recording: { recordRun: vi.fn(async () => ({ videos: [], screenshots: [] })) },
  };
  const service = new RunService(
    deps.runs as never,
    deps.events as never,
    deps.artifacts as never,
    deps.projects as never,
    deps.profiles as never,
    deps.registry as never,
    deps.processes as never,
    deps.worktrees as never,
    deps.support as never,
    deps.mergeGate as never,
    deps.review as never,
    deps.skills as never,
    deps.concurrency as never,
    deps.config as never,
    deps.bus as never,
    deps.recording as never,
  );
  return { service, deps };
}

/** A successful run_result + a worktree that produced changes. */
const SUCCESS_RESULT: RunResult = {
  runId: 'X',
  status: 'success',
  isError: false,
  finalText: 'done',
};

/** Wire processes.start to drive `events` through onEvent then resolve `result`. */
function wireStart(deps: Deps, result: RunResult, events: AgentEvent[] = []): void {
  deps.processes.start.mockImplementation(async (_adapter, req, onEvent) => {
    for (const e of events) onEvent(e);
    return { runId: req.runId, result: { ...result, runId: req.runId } };
  });
}

const WORKTREE = { path: '/wts/repo/run1', branch: 'agents-hub/run1', baseSha: 'base' };

describe('RunService', () => {
  beforeEach(() => {
    fsp.appendFile.mockClear();
    fsp.mkdir.mockClear();
    fsp.readFile.mockReset();
    fsp.writeFile.mockClear();
    existsSyncMock.mockReset();
    existsSyncMock.mockReturnValue(false);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ======================================================================
  // createRun (via launch / runToCompletion)
  // ======================================================================

  describe('createRun resolution', () => {
    it('404s when the project is missing', async () => {
      const { service, deps } = makeService();
      deps.support.requireProject.mockRejectedValue(new NotFoundException('Project not found'));
      await expect(
        service.runToCompletion({ projectId: 'gone', backendId: 'b1', prompt: 'hi' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('404s when the backend is missing', async () => {
      const { service, deps } = makeService();
      deps.support.requireBackend.mockRejectedValue(new NotFoundException('Backend not found'));
      await expect(
        service.runToCompletion({ projectId: 'p1', backendId: 'gone', prompt: 'hi' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('404s when the permission profile is missing', async () => {
      const { service, deps } = makeService();
      deps.profiles.findOne.mockResolvedValue(null);
      await expect(
        service.runToCompletion({
          projectId: 'p1',
          backendId: 'b1',
          prompt: 'hi',
          permissionProfileId: 'nope',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("a permission profile's permissionMode overrides the raw spec value", async () => {
      const { service, deps } = makeService();
      deps.profiles.findOne.mockResolvedValue({
        id: 'prof',
        permissionMode: 'acceptEdits',
        allowTools: ['Edit'],
        denyTools: [],
      });
      deps.worktrees.create.mockResolvedValue(WORKTREE);
      deps.worktrees.diff.mockResolvedValue({
        patch: '',
        filesChanged: 0,
        insertions: 0,
        deletions: 0,
      });
      wireStart(deps, SUCCESS_RESULT);

      await service.runToCompletion({
        projectId: 'p1',
        backendId: 'b1',
        prompt: 'hi',
        permissionMode: 'plan', // should be overridden by the profile
        permissionProfileId: 'prof',
      });

      // The persisted run carries the profile's permissionMode...
      const created = deps.runs.create.mock.calls[0][0] as { permissionMode?: string };
      expect(created.permissionMode).toBe('acceptEdits');
      // ...and the policy's allow list was threaded into the spawn request.
      const req = deps.processes.start.mock.calls[0][1] as {
        permissionMode?: string;
        allowTools?: string[];
      };
      expect(req.permissionMode).toBe('acceptEdits');
      expect(req.allowTools).toEqual(['Edit']);
    });
  });

  // ======================================================================
  // launch (fire-and-forget)
  // ======================================================================

  describe('launch', () => {
    it('returns the queued created run immediately and drives in the background', async () => {
      const { service, deps } = makeService();
      deps.worktrees.create.mockResolvedValue(WORKTREE);
      deps.worktrees.diff.mockResolvedValue({
        patch: '',
        filesChanged: 0,
        insertions: 0,
        deletions: 0,
      });
      wireStart(deps, SUCCESS_RESULT);

      const run = await service.launch({ projectId: 'p1', backendId: 'b1', prompt: 'hi' });
      // The returned run is the created row, tagged manual; it was first
      // persisted as `queued` (the live object is later mutated in place).
      expect(run.trigger).toBe('manual');
      expect(deps.runs.statusAtSave[0]).toBe('queued');

      // Background execution acquires then releases the gate.
      await vi.waitFor(() => expect(deps.concurrency.acquire).toHaveBeenCalledWith('b1'));
      await vi.waitFor(() => expect(deps.concurrency.release).toHaveBeenCalledWith('b1'));
    });

    it('marks the run failed if background execution throws', async () => {
      const { service, deps } = makeService();
      deps.concurrency.acquire.mockRejectedValue(new Error('gate boom'));
      // failRun path: findOne returns the row, save records the failure.
      deps.runs.findOne.mockResolvedValue({ id: 'run1', status: 'queued' });

      await service.launch({ projectId: 'p1', backendId: 'b1', prompt: 'hi' });
      await vi.waitFor(() => expect(deps.runs.statusAtSave).toContain('failed'));
    });
  });

  // ======================================================================
  // runToCompletion
  // ======================================================================

  describe('runToCompletion', () => {
    it('bypasses the concurrency gate and uses a provided worktree (not removed)', async () => {
      const { service, deps } = makeService();
      deps.worktrees.diff.mockResolvedValue({
        patch: 'p',
        filesChanged: 1,
        insertions: 2,
        deletions: 0,
      });
      wireStart(deps, SUCCESS_RESULT);

      const provided = { path: '/shared/wt', branch: 'shared', baseSha: 'sha0' };
      const res = await service.runToCompletion(
        { projectId: 'p1', backendId: 'b1', prompt: 'hi' },
        { worktree: provided },
      );

      expect(deps.concurrency.acquire).not.toHaveBeenCalled();
      expect(deps.worktrees.create).not.toHaveBeenCalled(); // provided worktree reused
      expect(res.run).toBeDefined();
      expect(res.result.status).toBe('success');
      expect(res.diff).toMatchObject({ filesChanged: 1, branch: 'shared', baseSha: 'sha0' });
    });

    it('defaults finalizeStatus to false: marks succeeded even with changes', async () => {
      const { service, deps } = makeService();
      deps.worktrees.create.mockResolvedValue(WORKTREE);
      deps.worktrees.diff.mockResolvedValue({
        patch: 'p',
        filesChanged: 3,
        insertions: 5,
        deletions: 0,
      });
      wireStart(deps, SUCCESS_RESULT);

      const res = await service.runToCompletion({ projectId: 'p1', backendId: 'b1', prompt: 'hi' });
      // finalizeStatus=false → no awaiting_review; succeeded despite changes.
      expect(res.run.status).toBe('succeeded');
    });
  });

  // ======================================================================
  // drive (via launch with finalizeStatus=true)
  // ======================================================================

  describe('drive', () => {
    async function driveOnce(opts: {
      result?: RunResult;
      events?: AgentEvent[];
      filesChanged?: number;
    }): Promise<{ deps: Deps; run: { status?: string; error?: string } }> {
      const { service, deps } = makeService();
      deps.worktrees.create.mockResolvedValue(WORKTREE);
      deps.worktrees.diff.mockResolvedValue({
        patch: 'PATCH',
        filesChanged: opts.filesChanged ?? 0,
        insertions: 1,
        deletions: 0,
      });
      wireStart(deps, opts.result ?? SUCCESS_RESULT, opts.events ?? []);
      await service.launch({ projectId: 'p1', backendId: 'b1', prompt: 'hi' });
      await vi.waitFor(() => expect(deps.concurrency.release).toHaveBeenCalled());
      // The last saved run reflects the settled status.
      const saves = deps.runs.save.mock.calls.map(
        ([r]) => r as { status?: string; error?: string },
      );
      return { deps, run: saves[saves.length - 1] };
    }

    it('happy path with changes settles to awaiting_review and writes a diff artifact', async () => {
      const { deps, run } = await driveOnce({ filesChanged: 2 });
      expect(run.status).toBe('awaiting_review');
      // Diff patch persisted to disk + a 'diff' artifact saved.
      expect(fsp.writeFile).toHaveBeenCalledWith('/runs/run1/diff.patch', 'PATCH', 'utf8');
      const artifactKinds = deps.artifacts.create.mock.calls.map(
        ([a]) => (a as { kind: string }).kind,
      );
      expect(artifactKinds).toContain('diff');
    });

    it('happy path with no changes settles to succeeded', async () => {
      const { run } = await driveOnce({ filesChanged: 0 });
      expect(run.status).toBe('succeeded');
    });

    it('records review media in the background when the project has a preview', async () => {
      const { service, deps } = makeService();
      deps.support.requireProject.mockResolvedValue({
        ...PROJECT,
        preview: { cmd: 'pnpm dev', url: 'http://localhost:4200' },
      });
      deps.worktrees.create.mockResolvedValue(WORKTREE);
      deps.worktrees.diff.mockResolvedValue({
        patch: 'P',
        filesChanged: 2,
        insertions: 1,
        deletions: 0,
      });
      deps.recording.recordRun.mockResolvedValue({
        videos: [
          {
            kind: 'video',
            file: 'review.mp4',
            path: '/runs/run1/media/review.mp4',
            bytes: 10,
            meta: {},
          },
        ],
        screenshots: [
          {
            kind: 'screenshot',
            file: 'review-01.png',
            path: '/runs/run1/media/review-01.png',
            bytes: 5,
            meta: {},
          },
        ],
      });
      wireStart(deps, SUCCESS_RESULT);

      await service.launch({ projectId: 'p1', backendId: 'b1', prompt: 'hi' });
      await vi.waitFor(() => expect(deps.recording.recordRun).toHaveBeenCalled());

      expect(deps.recording.recordRun).toHaveBeenCalledWith(
        expect.objectContaining({
          worktreePath: WORKTREE.path,
          outDir: '/runs/run1/media',
          name: 'review',
          preview: { cmd: 'pnpm dev', url: 'http://localhost:4200' },
        }),
      );
      await vi.waitFor(() => {
        const kinds = deps.artifacts.create.mock.calls.map(([a]) => (a as { kind: string }).kind);
        expect(kinds).toContain('video');
        expect(kinds).toContain('screenshot');
      });
    });

    it('does not record review media when the project has no preview', async () => {
      const { deps } = await driveOnce({ filesChanged: 2 });
      expect(deps.recording.recordRun).not.toHaveBeenCalled();
    });

    it('a recording failure never changes the settled run status', async () => {
      const { service, deps } = makeService();
      deps.support.requireProject.mockResolvedValue({
        ...PROJECT,
        preview: { cmd: 'pnpm dev', url: 'http://localhost:4200' },
      });
      deps.worktrees.create.mockResolvedValue(WORKTREE);
      deps.worktrees.diff.mockResolvedValue({
        patch: 'P',
        filesChanged: 2,
        insertions: 1,
        deletions: 0,
      });
      deps.recording.recordRun.mockRejectedValue(new Error('preview never started'));
      wireStart(deps, SUCCESS_RESULT);

      await service.launch({ projectId: 'p1', backendId: 'b1', prompt: 'hi' });
      await vi.waitFor(() => expect(deps.recording.recordRun).toHaveBeenCalled());

      // The run was already settled to awaiting_review before recording ran;
      // the rejection is swallowed and no media artifact is created.
      const lastSave = deps.runs.statusAtSave[deps.runs.statusAtSave.length - 1];
      expect(lastSave).toBe('awaiting_review');
      const kinds = deps.artifacts.create.mock.calls.map(([a]) => (a as { kind: string }).kind);
      expect(kinds).not.toContain('video');
    });

    it('persists each agent event with the parser-supplied seq', async () => {
      const events: AgentEvent[] = [
        {
          kind: 'run_started',
          runId: 'X',
          cli: 'claude',
          ts: 1,
          seq: 0,
          sessionId: 'sess',
        } as AgentEvent,
        {
          kind: 'assistant_message',
          runId: 'X',
          cli: 'claude',
          ts: 2,
          seq: 1,
          text: 'hi',
        } as AgentEvent,
      ];
      const { deps } = await driveOnce({ events });
      const persisted = deps.events.create.mock.calls.map(
        ([e]) => e as { seq: number; type: string },
      );
      expect(persisted).toEqual([
        expect.objectContaining({ seq: 0, type: 'run_started' }),
        expect.objectContaining({ seq: 1, type: 'assistant_message' }),
      ]);
      // On-disk JSONL log appended once per event.
      expect(fsp.appendFile).toHaveBeenCalledTimes(2);
    });

    it('an agent error result settles to failed', async () => {
      const { run } = await driveOnce({
        result: { runId: 'X', status: 'error', isError: true, finalText: 'kaboom' },
        filesChanged: 2,
      });
      expect(run.status).toBe('failed');
      expect(run.error).toBe('kaboom');
    });

    it('registers the on-disk event log as a log artifact when present', async () => {
      const { service, deps } = makeService();
      deps.worktrees.create.mockResolvedValue(WORKTREE);
      deps.worktrees.diff.mockResolvedValue({
        patch: 'p',
        filesChanged: 1,
        insertions: 1,
        deletions: 0,
      });
      existsSyncMock.mockReturnValue(true); // the JSONL log exists on disk
      deps.artifacts.findOne.mockResolvedValue(null); // not yet registered
      wireStart(deps, SUCCESS_RESULT);

      await service.launch({ projectId: 'p1', backendId: 'b1', prompt: 'hi' });
      await vi.waitFor(() => expect(deps.concurrency.release).toHaveBeenCalled());

      const kinds = deps.artifacts.create.mock.calls.map(([a]) => (a as { kind: string }).kind);
      expect(kinds).toContain('log');
    });
  });

  // ======================================================================
  // caps watchdog
  // ======================================================================

  describe('caps watchdog', () => {
    it('cost cap breach cancels and marks failed even if the agent reports success', async () => {
      const { service, deps } = makeService();
      deps.support.requireSettings.mockResolvedValue({ ...SETTINGS, maxCostUsd: 1 });
      deps.worktrees.create.mockResolvedValue(WORKTREE);
      deps.worktrees.diff.mockResolvedValue({
        patch: 'p',
        filesChanged: 1,
        insertions: 1,
        deletions: 0,
      });
      // A usage event blows the $1 cap, then the agent still reports success.
      const events: AgentEvent[] = [
        { kind: 'usage', runId: 'X', cli: 'claude', ts: 1, seq: 0, costUsd: 9 } as AgentEvent,
      ];
      wireStart(deps, SUCCESS_RESULT, events);

      await service.launch({ projectId: 'p1', backendId: 'b1', prompt: 'hi' });
      await vi.waitFor(() => expect(deps.concurrency.release).toHaveBeenCalled());

      expect(deps.processes.cancel).toHaveBeenCalledWith('run1');
      const saves = deps.runs.save.mock.calls.map(
        ([r]) => r as { status?: string; error?: string },
      );
      const final = saves[saves.length - 1];
      expect(final.status).toBe('failed');
      expect(final.error).toContain('cost_exceeded');
    });

    it('wall-clock cap breach cancels the run and marks it failed', async () => {
      vi.useFakeTimers();
      const { service, deps } = makeService();
      deps.support.requireSettings.mockResolvedValue({ ...SETTINGS, maxWallClockSec: 1 });
      deps.worktrees.create.mockResolvedValue(WORKTREE);
      deps.worktrees.diff.mockResolvedValue({
        patch: 'p',
        filesChanged: 0,
        insertions: 0,
        deletions: 0,
      });

      // start() never resolves until we cancel it via the watchdog.
      let resolveStart: (v: { runId: string; result: RunResult }) => void = () => undefined;
      deps.processes.start.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveStart = resolve;
          }),
      );
      deps.processes.cancel.mockImplementation(() => {
        resolveStart({
          runId: 'run1',
          result: { runId: 'run1', status: 'cancelled', isError: true },
        });
      });

      const launch = service.launch({ projectId: 'p1', backendId: 'b1', prompt: 'hi' });
      await launch;
      // Let the async admit chain reach processes.start, then trip the timer.
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(1000);
      await vi.runAllTimersAsync();

      expect(deps.processes.cancel).toHaveBeenCalled();
      const saves = deps.runs.save.mock.calls.map(
        ([r]) => r as { status?: string; error?: string },
      );
      const final = saves[saves.length - 1];
      expect(final.status).toBe('failed');
      expect(final.error).toContain('timed_out');
    });
  });

  // ======================================================================
  // approve / reject / cancel
  // ======================================================================

  describe('approve', () => {
    const awaiting = {
      id: 'run1',
      status: 'awaiting_review',
      projectId: 'p1',
      isolation: { worktreePath: '/wt', branch: 'agents-hub/run1', baseSha: 'base' },
    };

    it('gate pass: merges, records a commit artifact, settles succeeded', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue({ ...awaiting });
      deps.mergeGate.evaluateGate.mockResolvedValue({ passed: true, reasons: [] });
      deps.review.reviewMerge.mockResolvedValue({ commit: 'cabba9e' });

      const res = await service.approve('run1');
      expect(res.status).toBe('succeeded');
      expect(deps.review.reviewMerge).toHaveBeenCalledWith(
        { path: '/wt', branch: 'agents-hub/run1', baseSha: 'base' },
        '/repo',
        'merge',
        'agents-hub run run1',
      );
      const commitArtifact = deps.artifacts.create.mock.calls
        .map(([a]) => a as { kind: string; meta?: { commit?: string } })
        .find((a) => a.kind === 'commit');
      expect(commitArtifact?.meta?.commit).toBe('cabba9e');
    });

    it('gate fail: throws 422 with { message, reasons, testOutput } and does not merge', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue({ ...awaiting });
      deps.mergeGate.evaluateGate.mockResolvedValue({
        passed: false,
        reasons: ['too many files'],
        testOutput: 'fail log',
      });

      await expect(service.approve('run1')).rejects.toMatchObject({
        getStatus: expect.any(Function),
      });
      try {
        await service.approve('run1');
      } catch (err) {
        const e = err as HttpException;
        expect(e.getStatus()).toBe(HttpStatus.UNPROCESSABLE_ENTITY);
        expect(e.getResponse()).toEqual({
          message: 'Merge gate failed',
          reasons: ['too many files'],
          testOutput: 'fail log',
        });
      }
      expect(deps.review.reviewMerge).not.toHaveBeenCalled();
    });

    it('force skips the gate entirely and merges', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue({ ...awaiting });
      deps.review.reviewMerge.mockResolvedValue({ commit: 'x' });

      const res = await service.approve('run1', true);
      expect(res.status).toBe('succeeded');
      expect(deps.mergeGate.evaluateGate).not.toHaveBeenCalled();
      expect(deps.review.reviewMerge).toHaveBeenCalled();
    });

    it('400 when the run is not awaiting review', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue({ ...awaiting, status: 'running' });
      await expect(service.approve('run1')).rejects.toBeInstanceOf(BadRequestException);
    });

    it('400 when the run has no isolation worktree', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue({ ...awaiting, isolation: null });
      await expect(service.approve('run1')).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('reject', () => {
    it('discards the worktree and marks rejected', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue({
        id: 'run1',
        status: 'awaiting_review',
        isolation: { worktreePath: '/wt', branch: 'b', baseSha: 's' },
      });
      deps.review.reviewDiscard.mockResolvedValue(undefined);

      const res = await service.reject('run1');
      expect(res.status).toBe('rejected');
      expect(deps.review.reviewDiscard).toHaveBeenCalledWith({ path: '/wt' });
    });
  });

  describe('cancel', () => {
    it('cancels the live process and marks cancelled', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue({ id: 'run1', status: 'running' });
      const res = await service.cancel('run1');
      expect(deps.processes.cancel).toHaveBeenCalledWith('run1');
      expect(res.status).toBe('cancelled');
      expect(res.endedAt).toBeInstanceOf(Date);
    });
  });

  // ======================================================================
  // list (filters, pagination, enrichment)
  // ======================================================================

  describe('list', () => {
    function qbMock(rows: unknown[], total: number) {
      const qb = {
        orderBy: vi.fn(() => qb),
        andWhere: vi.fn(() => qb),
        skip: vi.fn(() => qb),
        take: vi.fn(() => qb),
        getManyAndCount: vi.fn(async () => [rows, total]),
      };
      return qb;
    }

    it('clamps limit (max 200) and offset (min 0), applies filters', async () => {
      const { service, deps } = makeService();
      const qb = qbMock([], 0);
      deps.runs.createQueryBuilder.mockReturnValue(qb);

      await service.list({
        limit: 9999,
        offset: -5,
        status: 'running',
        projectId: 'p1',
        backendId: 'b1',
      });

      expect(qb.take).toHaveBeenCalledWith(200);
      expect(qb.skip).toHaveBeenCalledWith(0);
      expect(qb.andWhere).toHaveBeenCalledWith('r.status = :status', { status: 'running' });
      expect(qb.andWhere).toHaveBeenCalledWith('r.projectId = :projectId', { projectId: 'p1' });
      expect(qb.andWhere).toHaveBeenCalledWith('r.backendId = :backendId', { backendId: 'b1' });
    });

    it('defaults limit to 50 and enriches items with projectName + backendKind', async () => {
      const { service, deps } = makeService();
      const rows = [{ id: 'r1', projectId: 'p1', backendId: 'b1' }];
      const qb = qbMock(rows, 1);
      deps.runs.createQueryBuilder.mockReturnValue(qb);
      deps.projects.find.mockResolvedValue([{ id: 'p1', name: 'Proj' }]);
      deps.support.findBackendsByIds.mockResolvedValue([{ id: 'b1', kind: 'claude' }]);

      const res = await service.list({});
      expect(qb.take).toHaveBeenCalledWith(50);
      expect(res.total).toBe(1);
      expect(res.items[0]).toMatchObject({ projectName: 'Proj', backendKind: 'claude' });
    });

    it('null-enriches when project/backend are gone', async () => {
      const { service, deps } = makeService();
      const rows = [{ id: 'r1', projectId: 'pX', backendId: 'bX' }];
      const qb = qbMock(rows, 1);
      deps.runs.createQueryBuilder.mockReturnValue(qb);
      deps.projects.find.mockResolvedValue([]);
      deps.support.findBackendsByIds.mockResolvedValue([]);

      const res = await service.list({});
      expect(res.items[0]).toMatchObject({ projectName: null, backendKind: null });
    });
  });

  // ======================================================================
  // getDiff / getLog / getEvents / get
  // ======================================================================

  describe('getDiff', () => {
    it('reads the patch from disk and spreads the stored meta', async () => {
      const { service, deps } = makeService();
      deps.artifacts.findOne.mockResolvedValue({
        path: '/runs/run1/diff.patch',
        meta: { filesChanged: 2, insertions: 7, branch: 'b' },
      });
      fsp.readFile.mockResolvedValue('THE PATCH');

      const res = await service.getDiff('run1');
      expect(res).toMatchObject({
        patch: 'THE PATCH',
        filesChanged: 2,
        insertions: 7,
        branch: 'b',
      });
    });

    it('404s when there is no diff artifact', async () => {
      const { service, deps } = makeService();
      deps.artifacts.findOne.mockResolvedValue(null);
      await expect(service.getDiff('run1')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('getLog', () => {
    it('reads the on-disk JSONL log', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue({ id: 'run1' });
      existsSyncMock.mockReturnValue(true);
      fsp.readFile.mockResolvedValue('{"seq":0}\n');

      await expect(service.getLog('run1')).resolves.toBe('{"seq":0}\n');
    });

    it('404s when the run exists but no log file is present', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue({ id: 'run1' });
      existsSyncMock.mockReturnValue(false);
      await expect(service.getLog('run1')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('404s (via get) when the run does not exist', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue(null);
      await expect(service.getLog('nope')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('listMedia / getMediaFile', () => {
    const VIDEO = {
      id: 'a1',
      runId: 'run1',
      kind: 'video',
      path: '/runs/run1/media/review.mp4',
      meta: { filename: 'review.mp4' },
      createdAt: new Date(0),
    };

    it('lists media artifacts as RunMediaItem with stream urls', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue({ id: 'run1' });
      deps.artifacts.find.mockResolvedValue([
        VIDEO,
        {
          id: 'a2',
          runId: 'run1',
          kind: 'screenshot',
          path: '/runs/run1/media/review-01.png',
          meta: { filename: 'review-01.png' },
          createdAt: new Date(0),
        },
      ]);

      const media = await service.listMedia('run1');

      expect(media).toEqual([
        {
          id: 'a1',
          kind: 'video',
          filename: 'review.mp4',
          url: '/api/runs/run1/media/a1',
          meta: { filename: 'review.mp4' },
          createdAt: new Date(0).toISOString(),
        },
        {
          id: 'a2',
          kind: 'screenshot',
          filename: 'review-01.png',
          url: '/api/runs/run1/media/a2',
          meta: { filename: 'review-01.png' },
          createdAt: new Date(0).toISOString(),
        },
      ]);
    });

    it('404s (via get) when the run does not exist', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue(null);
      await expect(service.listMedia('nope')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('getMediaFile returns the path + content-type for an existing media file', async () => {
      const { service, deps } = makeService();
      deps.artifacts.findOne.mockResolvedValue(VIDEO);
      existsSyncMock.mockReturnValue(true);

      await expect(service.getMediaFile('run1', 'a1')).resolves.toEqual({
        path: '/runs/run1/media/review.mp4',
        filename: 'review.mp4',
        contentType: 'video/mp4',
      });
    });

    it('getMediaFile 404s for an unknown / foreign artifact', async () => {
      const { service, deps } = makeService();
      deps.artifacts.findOne.mockResolvedValue(null);
      await expect(service.getMediaFile('run1', 'x')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('getMediaFile refuses a non-media artifact (no arbitrary file reads)', async () => {
      const { service, deps } = makeService();
      deps.artifacts.findOne.mockResolvedValue({
        id: 'd1',
        runId: 'run1',
        kind: 'diff',
        path: '/runs/run1/diff.patch',
        meta: {},
      });
      await expect(service.getMediaFile('run1', 'd1')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('getMediaFile 404s when the file is gone from disk', async () => {
      const { service, deps } = makeService();
      deps.artifacts.findOne.mockResolvedValue(VIDEO);
      existsSyncMock.mockReturnValue(false);
      await expect(service.getMediaFile('run1', 'a1')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('getEvents', () => {
    function eventsQbMock() {
      const qb = {
        where: vi.fn(() => qb),
        andWhere: vi.fn(() => qb),
        orderBy: vi.fn(() => qb),
        getMany: vi.fn(async () => []),
      };
      return qb;
    }

    it('defaults afterSeq to -1 so a fresh client gets seq=0', async () => {
      const { service, deps } = makeService();
      const qb = eventsQbMock();
      deps.events.createQueryBuilder.mockReturnValue(qb);

      await service.getEvents('run1');
      expect(qb.andWhere).toHaveBeenCalledWith('e.seq > :afterSeq', { afterSeq: -1 });
    });

    it('pages from a provided afterSeq', async () => {
      const { service, deps } = makeService();
      const qb = eventsQbMock();
      deps.events.createQueryBuilder.mockReturnValue(qb);

      await service.getEvents('run1', 5);
      expect(qb.andWhere).toHaveBeenCalledWith('e.seq > :afterSeq', { afterSeq: 5 });
    });
  });

  describe('get', () => {
    it('404s when the run is missing', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue(null);
      await expect(service.get('nope')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  // ======================================================================
  // buildDockerTransform (via docker isolation drive)
  // ======================================================================

  describe('docker isolation', () => {
    it("rejects a worktree path containing ':'", async () => {
      const { service, deps } = makeService();
      deps.support.requireSettings.mockResolvedValue({ ...SETTINGS, isolationMode: 'docker' });
      deps.worktrees.create.mockResolvedValue({
        path: '/wts/bad:path/run1',
        branch: 'b',
        baseSha: 'base',
      });
      // failRun fallback after the BadRequestException bubbles through launch.
      deps.runs.findOne.mockResolvedValue({ id: 'run1', status: 'running' });

      await service.launch({ projectId: 'p1', backendId: 'b1', prompt: 'hi' });
      // The drive throws BadRequest synchronously inside buildDockerTransform;
      // launch's catch routes it to failRun → a 'failed' save.
      await vi.waitFor(() => expect(deps.runs.statusAtSave).toContain('failed'));
      expect(deps.processes.start).not.toHaveBeenCalled();
    });

    it('builds a docker-run transform that wraps the inner CLI argv', async () => {
      const { service, deps } = makeService();
      deps.support.requireSettings.mockResolvedValue({ ...SETTINGS, isolationMode: 'docker' });
      deps.worktrees.create.mockResolvedValue(WORKTREE);
      deps.worktrees.diff.mockResolvedValue({
        patch: '',
        filesChanged: 0,
        insertions: 0,
        deletions: 0,
      });
      wireStart(deps, SUCCESS_RESULT);

      await service.launch({ projectId: 'p1', backendId: 'b1', prompt: 'hi' });
      await vi.waitFor(() => expect(deps.processes.start).toHaveBeenCalled());

      // The 4th arg to processes.start carries the spawn transform; applying it
      // to a host spec must yield a `docker run` argv invoking the inner CLI.
      const startOpts = deps.processes.start.mock.calls[0][3] as {
        transformSpec?: (s: unknown) => { cmd: string; args: string[] };
      };
      const transform = startOpts.transformSpec;
      expect(transform).toBeTypeOf('function');
      const docker = (transform as (s: unknown) => { cmd: string; args: string[] })({
        cmd: '/usr/bin/claude',
        args: ['-p', 'hi'],
        cwd: WORKTREE.path,
        env: {},
      });
      expect(docker.cmd).toBe('docker');
      expect(docker.args[0]).toBe('run');
      expect(docker.args).toContain('claude'); // inner CLI invoked by name
    });
  });

  // ======================================================================
  // evaluateGate delegation + dockerAgentImage config
  // ======================================================================

  it('evaluateGate delegates to MergeGateService', async () => {
    const { service, deps } = makeService();
    deps.mergeGate.evaluateGate.mockResolvedValue({ passed: true, reasons: [] });
    await service.evaluateGate('run1');
    expect(deps.mergeGate.evaluateGate).toHaveBeenCalledWith('run1');
  });

  // ======================================================================
  // two-step (plan → approve → implement)
  // ======================================================================

  describe('two-step', () => {
    it('launches the plan phase, injects/cleans skills, captures the spec, and awaits plan approval', async () => {
      const { service, deps } = makeService();
      deps.worktrees.create.mockResolvedValue(WORKTREE);
      deps.worktrees.diff.mockResolvedValue({
        patch: 'p',
        filesChanged: 1,
        insertions: 1,
        deletions: 0,
      });
      // captureSpec reads the spec the plan agent wrote.
      existsSyncMock.mockReturnValue(true);
      fsp.readFile.mockResolvedValue('# Spec');
      wireStart(deps, SUCCESS_RESULT);

      const run = await service.launch({
        projectId: 'p1',
        backendId: 'b1',
        prompt: 'add a button',
        mode: 'two_step',
      });
      expect(run.mode).toBe('two_step');
      expect(run.phase).toBe('plan');
      expect(run.twoStep?.plan.backendId).toBe('b1');

      await vi.waitFor(() => expect(deps.runs.statusAtSave).toContain('awaiting_plan_approval'));
      // Skills injected before the run and stripped before the diff.
      expect(deps.skills.inject).toHaveBeenCalledWith(WORKTREE.path);
      expect(deps.skills.cleanup).toHaveBeenCalledWith(WORKTREE.path);

      const saves = deps.runs.save.mock.calls.map(([r]) => r as { status?: string; spec?: string });
      const last = saves[saves.length - 1];
      expect(last.status).toBe('awaiting_plan_approval');
      expect(last.spec).toBe('# Spec');
    });

    const awaitingPlan = {
      id: 'run1',
      mode: 'two_step' as const,
      phase: 'plan' as const,
      status: 'awaiting_plan_approval',
      projectId: 'p1',
      prompt: 'add a button',
      spec: '# Spec',
      isolation: {
        strategy: 'worktree',
        worktreePath: '/wts/run1',
        branch: 'agents-hub/run1',
        baseSha: 'base',
      },
      twoStep: {
        plan: { backendId: 'b1', model: 'opus', permissionProfileId: null, permissionMode: 'plan' },
        implement: {
          backendId: 'b1',
          model: 'sonnet',
          permissionProfileId: null,
          permissionMode: 'acceptEdits',
        },
      },
    };

    it('approvePlan drives the implement phase in the SAME worktree, settling to awaiting_review', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue({ ...awaitingPlan });
      deps.worktrees.diff.mockResolvedValue({
        patch: 'p',
        filesChanged: 2,
        insertions: 3,
        deletions: 0,
      });
      wireStart(deps, SUCCESS_RESULT);

      const run = await service.approvePlan('run1');
      expect(run.phase).toBe('implement');
      // implement phase swapped in the implement backend/model.
      expect(run.model).toBe('sonnet');

      await vi.waitFor(() => expect(deps.runs.statusAtSave).toContain('awaiting_review'));
      // Reused the plan worktree — no new one created.
      expect(deps.worktrees.create).not.toHaveBeenCalled();
    });

    it('rejectPlan discards the worktree and marks the run rejected', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue({ ...awaitingPlan });

      const run = await service.rejectPlan('run1');
      expect(deps.review.reviewDiscard).toHaveBeenCalledWith({ path: '/wts/run1' });
      expect(run.status).toBe('rejected');
    });

    it('approvePlan rejects a run that is not awaiting plan approval', async () => {
      const { service, deps } = makeService();
      deps.runs.findOne.mockResolvedValue({ id: 'run1', mode: 'two_step', status: 'running' });
      await expect(service.approvePlan('run1')).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
