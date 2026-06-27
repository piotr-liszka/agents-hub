import { BadRequestException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Project,
  Run,
  Workflow,
  WorkflowRun,
  WorkflowStepRun,
} from '@agents-hub/server-database';
import { WorkflowService } from './workflow.service';

// NOTE on wiring: esbuild (Vitest's transformer) drops `emitDecoratorMetadata`,
// so Nest cannot resolve the service's type-injected, non-`@Inject` params
// (RunService/WorktreeService/RunSupportService/ReviewService/EventEmitter2) via
// `Test.createTestingModule` — they would come back `undefined`. We therefore
// instantiate `WorkflowService` directly with positional vi.fn mocks, which is
// equivalent for a unit test and sidesteps the metadata limitation.

/* --------------------------------------------------------------------------
 * Test doubles
 * ------------------------------------------------------------------------ */

/** A tiny stand-in repo over an array, supporting the calls the service makes. */
class FakeRepo<T extends { id?: string }> {
  rows: T[] = [];
  private seq = 0;

  create = vi.fn((data: Partial<T>): T => ({ ...(data as T) }));

  save = vi.fn(async (entity: T): Promise<T> => {
    if (!entity.id) entity.id = `id-${++this.seq}`;
    const idx = this.rows.findIndex((r) => r.id === entity.id);
    if (idx >= 0) this.rows[idx] = entity;
    else this.rows.push(entity);
    return entity;
  });

  findOne = vi.fn(async ({ where }: { where: Record<string, unknown> }): Promise<T | null> => {
    return this.rows.find((r) => matches(r, where)) ?? null;
  });

  find = vi.fn(async (opts?: { where?: Record<string, unknown> }): Promise<T[]> => {
    if (!opts?.where) return [...this.rows];
    return this.rows.filter((r) => matches(r, opts.where as Record<string, unknown>));
  });

  remove = vi.fn(async (entity: T): Promise<T> => {
    this.rows = this.rows.filter((r) => r.id !== entity.id);
    return entity;
  });

  delete = vi.fn(async (): Promise<void> => undefined);
}

/** Loose `where` matcher that understands typeorm `In([...])` markers. */
function matches(row: Record<string, unknown>, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (
      v &&
      typeof v === 'object' &&
      '_type' in (v as object) &&
      (v as { _type: string })._type === 'in'
    ) {
      return ((v as { _value: unknown[] })._value ?? []).includes(row[k]);
    }
    return row[k] === v;
  });
}

const wt = (path: string) => ({
  path,
  branch: `agents/${path}`,
  baseSha: `sha-${path}`,
});

/** Build a runToCompletion outcome with a given status + diff. */
function outcome(
  opts: {
    runId?: string;
    status?: string;
    summary?: string;
    finalText?: string;
    filesChanged?: number;
    insertions?: number;
    deletions?: number;
    worktreePath?: string;
    projectId?: string;
  } = {},
) {
  const filesChanged = opts.filesChanged ?? 0;
  return {
    run: {
      id: opts.runId ?? 'run-x',
      status: opts.status ?? 'succeeded',
      summary: opts.summary,
      error: undefined,
      projectId: opts.projectId ?? 'proj-1',
      isolation: opts.worktreePath ? { worktreePath: opts.worktreePath } : undefined,
    },
    result: { finalText: opts.finalText },
    diff:
      filesChanged > 0 || opts.insertions || opts.deletions
        ? {
            filesChanged,
            insertions: opts.insertions ?? 0,
            deletions: opts.deletions ?? 0,
            branch: 'b',
            baseSha: 's',
          }
        : { filesChanged: 0, insertions: 0, deletions: 0, branch: 'b', baseSha: 's' },
  } as never;
}

interface Harness {
  service: WorkflowService;
  workflows: FakeRepo<Workflow>;
  workflowRuns: FakeRepo<WorkflowRun>;
  stepRuns: FakeRepo<WorkflowStepRun>;
  projects: FakeRepo<Project>;
  runs: FakeRepo<Run>;
  runService: {
    runToCompletion: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
  };
  worktrees: {
    create: ReturnType<typeof vi.fn>;
    diff: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };
  support: {
    requireProject: ReturnType<typeof vi.fn>;
    requireSettings: ReturnType<typeof vi.fn>;
    resolveBackend: ReturnType<typeof vi.fn>;
  };
  review: {
    reviewMerge: ReturnType<typeof vi.fn>;
    reviewDiscard: ReturnType<typeof vi.fn>;
  };
  bus: { emit: ReturnType<typeof vi.fn> };
}

async function makeHarness(): Promise<Harness> {
  const workflows = new FakeRepo<Workflow>();
  const workflowRuns = new FakeRepo<WorkflowRun>();
  const stepRuns = new FakeRepo<WorkflowStepRun>();
  const projects = new FakeRepo<Project>();
  const runs = new FakeRepo<Run>();

  const runService = {
    runToCompletion: vi.fn(async () => outcome({ filesChanged: 1 })),
    cancel: vi.fn(async () => undefined),
  };
  let wtSeq = 0;
  const worktrees = {
    create: vi.fn(async () => {
      const created = wt(`w${++wtSeq}`);
      return { path: created.path, branch: created.branch, baseSha: created.baseSha };
    }),
    diff: vi.fn(async () => ({ filesChanged: 1, insertions: 2, deletions: 0 })),
    remove: vi.fn(async () => undefined),
  };
  const support = {
    requireProject: vi.fn(async (id: string) => ({
      id,
      name: `Project ${id}`,
      absPath: `/repos/${id}`,
      defaultBranch: 'main',
      tags: [],
    })),
    requireSettings: vi.fn(async () => ({ worktreesRoot: '/wt' })),
    resolveBackend: vi.fn(async (id: string | null | undefined) => ({
      id: id ?? 'backend-default',
    })),
  };
  const review = {
    reviewMerge: vi.fn(async () => ({ commit: 'abc' })),
    reviewDiscard: vi.fn(async () => undefined),
  };
  const bus = { emit: vi.fn() };

  const service = new WorkflowService(
    workflows as never,
    workflowRuns as never,
    stepRuns as never,
    projects as never,
    runs as never,
    runService as never,
    worktrees as never,
    support as never,
    review as never,
    bus as never,
  );

  return {
    service,
    workflows,
    workflowRuns,
    stepRuns,
    projects,
    runs,
    runService,
    worktrees,
    support,
    review,
    bus,
  };
}

/** Wait for the fire-and-forget `execute(...)` promise launched by `launch()`. */
async function flush(): Promise<void> {
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
}

const seqWorkflow = (overrides: Partial<Workflow> = {}): Workflow =>
  ({
    id: 'wf-seq',
    name: 'Seq',
    kind: 'sequential',
    config: {
      steps: [
        { key: 'plan', promptTemplate: 'plan {{input.prompt}}' },
        { key: 'impl', promptTemplate: 'use {{steps.plan.summary}}' },
      ],
    },
    defaultBackendId: 'be',
    concurrencyLimit: 3,
    ...overrides,
  }) as Workflow;

const fanOutWorkflow = (overrides: Partial<Workflow> = {}): Workflow =>
  ({
    id: 'wf-fan',
    name: 'Fan',
    kind: 'fan_out',
    config: {
      n: 3,
      implementPromptTemplate: 'impl {{input.prompt}}',
      judge: { promptTemplate: 'judge them' },
    },
    defaultBackendId: 'be',
    concurrencyLimit: 3,
    ...overrides,
  }) as Workflow;

const crossRepoWorkflow = (overrides: Partial<Workflow> = {}): Workflow =>
  ({
    id: 'wf-cross',
    name: 'Cross',
    kind: 'cross_repo',
    config: {
      promptTemplate: 'fix {{input.prompt}}',
      targeting: { projectIds: ['p1', 'p2'] },
    },
    defaultBackendId: 'be',
    concurrencyLimit: 3,
    ...overrides,
  }) as Workflow;

/* --------------------------------------------------------------------------
 * validateConfig (exercised via create)
 * ------------------------------------------------------------------------ */

describe('WorkflowService.validateConfig (via create)', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await makeHarness();
  });

  it('accepts a valid sequential config', async () => {
    await expect(
      h.service.create({
        name: 'S',
        kind: 'sequential',
        config: { steps: [{ key: 'a', promptTemplate: 'x' }] },
      } as never),
    ).resolves.toBeDefined();
  });

  it('rejects empty sequential steps', async () => {
    await expect(
      h.service.create({ name: 'S', kind: 'sequential', config: { steps: [] } } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a non-array sequential steps', async () => {
    await expect(
      h.service.create({ name: 'S', kind: 'sequential', config: {} } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a sequential step missing key/promptTemplate', async () => {
    await expect(
      h.service.create({
        name: 'S',
        kind: 'sequential',
        config: { steps: [{ key: 'a' }] },
      } as never),
    ).rejects.toThrow('promptTemplate');
  });

  it('rejects duplicate sequential step keys', async () => {
    await expect(
      h.service.create({
        name: 'S',
        kind: 'sequential',
        config: {
          steps: [
            { key: 'a', promptTemplate: 'x' },
            { key: 'a', promptTemplate: 'y' },
          ],
        },
      } as never),
    ).rejects.toThrow('duplicate');
  });

  it('accepts a valid fan_out config', async () => {
    await expect(
      h.service.create({
        name: 'F',
        kind: 'fan_out',
        config: { n: 2, implementPromptTemplate: 'i', judge: { promptTemplate: 'j' } },
      } as never),
    ).resolves.toBeDefined();
  });

  it('rejects fan_out with n < 1', async () => {
    await expect(
      h.service.create({
        name: 'F',
        kind: 'fan_out',
        config: { n: 0, implementPromptTemplate: 'i', judge: { promptTemplate: 'j' } },
      } as never),
    ).rejects.toThrow('n >= 1');
  });

  it('rejects fan_out missing implementPromptTemplate', async () => {
    await expect(
      h.service.create({
        name: 'F',
        kind: 'fan_out',
        config: { n: 2, judge: { promptTemplate: 'j' } },
      } as never),
    ).rejects.toThrow('implementPromptTemplate');
  });

  it('rejects fan_out missing judge.promptTemplate', async () => {
    await expect(
      h.service.create({
        name: 'F',
        kind: 'fan_out',
        config: { n: 2, implementPromptTemplate: 'i', judge: {} },
      } as never),
    ).rejects.toThrow('judge.promptTemplate');
  });

  it('accepts a cross_repo config targeting by tag', async () => {
    await expect(
      h.service.create({
        name: 'C',
        kind: 'cross_repo',
        config: { promptTemplate: 'p', targeting: { tag: 'svc' } },
      } as never),
    ).resolves.toBeDefined();
  });

  it('accepts a cross_repo config targeting by projectIds', async () => {
    await expect(
      h.service.create({
        name: 'C',
        kind: 'cross_repo',
        config: { promptTemplate: 'p', targeting: { projectIds: ['x'] } },
      } as never),
    ).resolves.toBeDefined();
  });

  it('rejects cross_repo missing promptTemplate', async () => {
    await expect(
      h.service.create({
        name: 'C',
        kind: 'cross_repo',
        config: { targeting: { tag: 'svc' } },
      } as never),
    ).rejects.toThrow('promptTemplate');
  });

  it('rejects cross_repo with no targeting', async () => {
    await expect(
      h.service.create({
        name: 'C',
        kind: 'cross_repo',
        config: { promptTemplate: 'p', targeting: {} },
      } as never),
    ).rejects.toThrow('targeting');
  });

  it('rejects an unknown workflow kind', async () => {
    await expect(
      h.service.create({ name: 'X', kind: 'bogus', config: {} } as never),
    ).rejects.toThrow('Unknown workflow kind');
  });

  it('applies the concurrencyLimit default of 3', async () => {
    const created = await h.service.create({
      name: 'S',
      kind: 'sequential',
      config: { steps: [{ key: 'a', promptTemplate: 'x' }] },
    } as never);
    expect(created.concurrencyLimit).toBe(3);
  });
});

/* --------------------------------------------------------------------------
 * CRUD edges
 * ------------------------------------------------------------------------ */

describe('WorkflowService CRUD', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await makeHarness();
  });

  it('get throws NotFound for a missing workflow', async () => {
    await expect(h.service.get('nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('update validates a new config and persists changed fields', async () => {
    h.workflows.rows.push(seqWorkflow());
    const updated = await h.service.update('wf-seq', { name: 'Renamed' } as never);
    expect(updated.name).toBe('Renamed');
  });

  it('update rejects an invalid replacement config', async () => {
    h.workflows.rows.push(seqWorkflow());
    await expect(
      h.service.update('wf-seq', { config: { steps: [] } } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('remove deletes an existing workflow', async () => {
    h.workflows.rows.push(seqWorkflow());
    await h.service.remove('wf-seq');
    expect(h.workflows.remove).toHaveBeenCalled();
  });

  it('getRun throws NotFound for a missing run', async () => {
    await expect(h.service.getRun('nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('getRun enriches with steps + workflow denormalized fields', async () => {
    h.workflows.rows.push(seqWorkflow());
    h.workflowRuns.rows.push({ id: 'r1', workflowId: 'wf-seq' } as WorkflowRun);
    h.stepRuns.rows.push({ id: 's1', workflowRunId: 'r1', key: 'plan' } as WorkflowStepRun);
    const detail = await h.service.getRun('r1');
    expect(detail.steps).toHaveLength(1);
    expect(detail.workflowName).toBe('Seq');
    expect(detail.workflowKind).toBe('sequential');
  });
});

/* --------------------------------------------------------------------------
 * launch
 * ------------------------------------------------------------------------ */

describe('WorkflowService.launch', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await makeHarness();
    // Keep execute() from doing real work during launch-only assertions:
    // resolve runToCompletion to a clean no-change success.
    h.runService.runToCompletion.mockResolvedValue(outcome({ filesChanged: 0 }));
    h.worktrees.diff.mockResolvedValue({ filesChanged: 0, insertions: 0, deletions: 0 });
  });

  it('requires projectId for sequential', async () => {
    h.workflows.rows.push(seqWorkflow());
    await expect(h.service.launch('wf-seq', { prompt: 'p' } as never)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('requires projectId for fan_out', async () => {
    h.workflows.rows.push(fanOutWorkflow());
    await expect(h.service.launch('wf-fan', { prompt: 'p' } as never)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('does NOT require projectId for cross_repo', async () => {
    h.workflows.rows.push(crossRepoWorkflow());
    h.projects.rows.push({ id: 'p1', name: 'P1' } as Project, { id: 'p2', name: 'P2' } as Project);
    const run = await h.service.launch('wf-cross', { prompt: 'p' } as never);
    expect(run.status).toBe('running');
    await flush();
  });

  it('creates a WorkflowRun (running) and emits status', async () => {
    h.workflows.rows.push(seqWorkflow());
    const run = await h.service.launch('wf-seq', { prompt: 'p', projectId: 'proj-1' } as never);
    expect(run.status).toBe('running');
    expect(run.input).toEqual({ prompt: 'p', projectId: 'proj-1' });
    expect(h.bus.emit).toHaveBeenCalled();
    await flush();
  });

  it('pre-creates one step row per sequential step with dependsOn chaining', async () => {
    h.workflows.rows.push(seqWorkflow());
    await h.service.launch('wf-seq', { prompt: 'p', projectId: 'proj-1' } as never);
    const planSteps = h.stepRuns.rows.filter((s) => s.key === 'plan');
    const implSteps = h.stepRuns.rows.filter((s) => s.key === 'impl');
    expect(planSteps[0].dependsOn).toEqual([]);
    expect(implSteps[0].dependsOn).toEqual(['plan']);
    await flush();
  });

  it('pre-creates N candidate rows + a judge row for fan_out', async () => {
    h.workflows.rows.push(fanOutWorkflow());
    await h.service.launch('wf-fan', { prompt: 'p', projectId: 'proj-1' } as never);
    const candidates = h.stepRuns.rows.filter((s) => s.key.startsWith('candidate-'));
    const judge = h.stepRuns.rows.filter((s) => s.key === 'judge');
    expect(candidates).toHaveLength(3);
    expect(judge).toHaveLength(1);
    expect(judge[0].dependsOn).toEqual(['candidate-1', 'candidate-2', 'candidate-3']);
    await flush();
  });

  it('pre-creates one step row per resolved cross_repo target (keyed by project id)', async () => {
    h.workflows.rows.push(crossRepoWorkflow());
    h.projects.rows.push({ id: 'p1', name: 'P1' } as Project, { id: 'p2', name: 'P2' } as Project);
    await h.service.launch('wf-cross', { prompt: 'p' } as never);
    const keys = h.stepRuns.rows.map((s) => s.key).sort();
    expect(keys).toEqual(['p1', 'p2']);
    await flush();
  });
});

/* --------------------------------------------------------------------------
 * executeSequential (driven through launch + flush)
 * ------------------------------------------------------------------------ */

describe('WorkflowService.executeSequential', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await makeHarness();
  });

  it('uses ONE shared worktree across all steps and threads context into prompts', async () => {
    h.workflows.rows.push(seqWorkflow());
    h.runService.runToCompletion
      .mockResolvedValueOnce(outcome({ runId: 'r-plan', summary: 'THE-PLAN', filesChanged: 0 }))
      .mockResolvedValueOnce(outcome({ runId: 'r-impl', summary: 'done', filesChanged: 0 }));
    await h.service.launch('wf-seq', { prompt: 'ask', projectId: 'proj-1' } as never);
    await flush();

    // One shared worktree created for the whole run.
    expect(h.worktrees.create).toHaveBeenCalledTimes(1);
    // Both steps ran in the SAME provided worktree.
    const calls = h.runService.runToCompletion.mock.calls;
    expect(calls[0][1].worktree).toEqual(calls[1][1].worktree);
    // The second step's prompt embedded the first step's summary.
    expect(calls[1][0].prompt).toContain('THE-PLAN');
  });

  it('marks awaiting_review + stores reviewWorktree when the shared diff has changes', async () => {
    h.workflows.rows.push(seqWorkflow());
    h.runService.runToCompletion.mockResolvedValue(outcome({ filesChanged: 0 }));
    h.worktrees.diff.mockResolvedValue({ filesChanged: 3, insertions: 5, deletions: 1 });
    await h.service.launch('wf-seq', { prompt: 'p', projectId: 'proj-1' } as never);
    await flush();
    const run = h.workflowRuns.rows[0];
    expect(run.status).toBe('awaiting_review');
    expect(run.reviewWorktree?.projectId).toBe('proj-1');
  });

  it('marks succeeded + removes the worktree when the shared diff is empty', async () => {
    h.workflows.rows.push(seqWorkflow());
    h.runService.runToCompletion.mockResolvedValue(outcome({ filesChanged: 0 }));
    h.worktrees.diff.mockResolvedValue({ filesChanged: 0, insertions: 0, deletions: 0 });
    await h.service.launch('wf-seq', { prompt: 'p', projectId: 'proj-1' } as never);
    await flush();
    expect(h.workflowRuns.rows[0].status).toBe('succeeded');
    expect(h.worktrees.remove).toHaveBeenCalled();
  });

  it('on a failed step: skips remaining, removes the worktree, marks the run failed', async () => {
    h.workflows.rows.push(seqWorkflow());
    h.runService.runToCompletion.mockResolvedValueOnce(
      outcome({ runId: 'r-plan', status: 'failed' }),
    );
    await h.service.launch('wf-seq', { prompt: 'p', projectId: 'proj-1' } as never);
    await flush();

    expect(h.workflowRuns.rows[0].status).toBe('failed');
    // Second step never ran.
    expect(h.runService.runToCompletion).toHaveBeenCalledTimes(1);
    // Remaining 'impl' step skipped.
    const impl = h.stepRuns.rows.find((s) => s.key === 'impl');
    expect(impl?.status).toBe('skipped');
    // Plan step recorded as failed.
    const plan = h.stepRuns.rows.find((s) => s.key === 'plan');
    expect(plan?.status).toBe('failed');
    expect(h.worktrees.remove).toHaveBeenCalled();
  });

  it('a thrown step error is caught, run marked failed', async () => {
    h.workflows.rows.push(seqWorkflow());
    h.runService.runToCompletion.mockRejectedValueOnce(new Error('kaboom'));
    await h.service.launch('wf-seq', { prompt: 'p', projectId: 'proj-1' } as never);
    await flush();
    expect(h.workflowRuns.rows[0].status).toBe('failed');
    const plan = h.stepRuns.rows.find((s) => s.key === 'plan');
    expect(plan?.error).toBe('kaboom');
  });
});

/* --------------------------------------------------------------------------
 * executeFanOut
 * ------------------------------------------------------------------------ */

describe('WorkflowService.executeFanOut', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await makeHarness();
  });

  it('creates N candidate worktrees and runs a judge, then awaits review on a winner', async () => {
    h.workflows.rows.push(fanOutWorkflow());
    // 3 candidates succeed with diffs, then the judge runs.
    h.runService.runToCompletion.mockImplementation(async (spec: never, opts: never) => {
      const key = (opts as { stepKey?: string }).stepKey;
      if (key === 'judge') {
        return outcome({ runId: 'r-judge', summary: 'candidate-2 wins', worktreePath: 'judge-wt' });
      }
      return outcome({ runId: `r-${key}`, summary: `${key} summary`, filesChanged: 1 });
    });
    await h.service.launch('wf-fan', { prompt: 'p', projectId: 'proj-1' } as never);
    await flush();

    // 3 candidate worktrees created (judge does not create one in-test).
    expect(h.worktrees.create).toHaveBeenCalledTimes(3);
    const run = h.workflowRuns.rows[0];
    expect(run.status).toBe('awaiting_review');
    // Judge explicitly picked candidate-2 → review worktree is candidate-2's.
    expect(run.reviewWorktree?.path).toBe('w2');
    // The two loser worktrees were removed (plus the judge throwaway).
    expect(h.worktrees.remove).toHaveBeenCalled();
  });

  it('fails the run when all candidates fail', async () => {
    h.workflows.rows.push(fanOutWorkflow());
    h.runService.runToCompletion.mockResolvedValue(outcome({ status: 'failed' }));
    await h.service.launch('wf-fan', { prompt: 'p', projectId: 'proj-1' } as never);
    await flush();
    expect(h.workflowRuns.rows[0].status).toBe('failed');
    expect(h.workflowRuns.rows[0].error).toContain('all candidate steps failed');
  });

  it('pickWinner falls back to the largest non-empty diff when the judge is silent', async () => {
    h.workflows.rows.push(fanOutWorkflow());
    h.runService.runToCompletion.mockImplementation(async (spec: never, opts: never) => {
      const key = (opts as { stepKey?: string }).stepKey;
      if (key === 'judge') return outcome({ runId: 'r-judge', summary: 'no clear pick' });
      const sizes: Record<string, number> = {
        'candidate-1': 1,
        'candidate-2': 9,
        'candidate-3': 4,
      };
      return outcome({ runId: `r-${key}`, summary: key, filesChanged: sizes[key as string] });
    });
    await h.service.launch('wf-fan', { prompt: 'p', projectId: 'proj-1' } as never);
    await flush();
    // candidate-2 has the biggest diff → worktree w2.
    expect(h.workflowRuns.rows[0].reviewWorktree?.path).toBe('w2');
  });

  it('pickWinner falls back to the first live candidate when all diffs are empty and judge is silent', async () => {
    h.workflows.rows.push(fanOutWorkflow());
    h.runService.runToCompletion.mockImplementation(async (spec: never, opts: never) => {
      const key = (opts as { stepKey?: string }).stepKey;
      if (key === 'judge') return outcome({ runId: 'r-judge', summary: 'meh' });
      return outcome({ runId: `r-${key}`, summary: key, filesChanged: 0 });
    });
    await h.service.launch('wf-fan', { prompt: 'p', projectId: 'proj-1' } as never);
    await flush();
    // First live candidate is candidate-1 → first created worktree w1.
    expect(h.workflowRuns.rows[0].reviewWorktree?.path).toBe('w1');
  });

  it('a non-fatal judge failure still selects a winner via fallback', async () => {
    h.workflows.rows.push(fanOutWorkflow());
    h.runService.runToCompletion.mockImplementation(async (spec: never, opts: never) => {
      const key = (opts as { stepKey?: string }).stepKey;
      if (key === 'judge') throw new Error('judge crashed');
      const sizes: Record<string, number> = {
        'candidate-1': 2,
        'candidate-2': 1,
        'candidate-3': 1,
      };
      return outcome({ runId: `r-${key}`, summary: key, filesChanged: sizes[key as string] });
    });
    await h.service.launch('wf-fan', { prompt: 'p', projectId: 'proj-1' } as never);
    await flush();
    // Judge failed but selection continues → biggest diff candidate-1 (w1).
    expect(h.workflowRuns.rows[0].status).toBe('awaiting_review');
    expect(h.workflowRuns.rows[0].reviewWorktree?.path).toBe('w1');
    const judge = h.stepRuns.rows.find((s) => s.key === 'judge');
    expect(judge?.status).toBe('failed');
  });

  it('removes ALL live candidate worktrees when the guarded selection block throws', async () => {
    h.workflows.rows.push(fanOutWorkflow());
    h.runService.runToCompletion.mockImplementation(async (spec: never, opts: never) => {
      const key = (opts as { stepKey?: string }).stepKey;
      if (key === 'judge') return outcome({ runId: 'r-judge', summary: 'candidate-1' });
      return outcome({ runId: `r-${key}`, summary: key, filesChanged: 1 });
    });
    // Make the post-judge save throw so the whole try-block fails AFTER candidates exist.
    let saves = 0;
    const realSave = h.workflowRuns.save.getMockImplementation()!;
    h.workflowRuns.save.mockImplementation(async (entity: WorkflowRun) => {
      saves++;
      // The save inside the guarded block (after the judge) is the 4th+ save.
      if (saves >= 4) throw new Error('save blew up');
      return realSave(entity);
    });

    await h.service.launch('wf-fan', { prompt: 'p', projectId: 'proj-1' } as never);
    await flush();

    // All three candidate worktrees (w1,w2,w3) must have been removed by the
    // guarded cleanup. Collect every removed path.
    const removed = h.worktrees.remove.mock.calls.map((c) => c[0]);
    expect(removed).toEqual(expect.arrayContaining(['w1', 'w2', 'w3']));
    // The launch error handler then marks the run failed.
    expect(h.workflowRuns.rows[0].status).toBe('failed');
  });
});

/* --------------------------------------------------------------------------
 * executeCrossRepo
 * ------------------------------------------------------------------------ */

describe('WorkflowService.executeCrossRepo', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await makeHarness();
  });

  it('resolves targeting → projects, runs each in its own worktree, succeeds when all ok', async () => {
    h.workflows.rows.push(crossRepoWorkflow());
    h.projects.rows.push({ id: 'p1', name: 'P1' } as Project, { id: 'p2', name: 'P2' } as Project);
    h.runService.runToCompletion.mockImplementation(async (spec: never, opts: never) => {
      const key = (opts as { stepKey?: string }).stepKey;
      h.runs.rows.push({ id: `child-${key}`, status: 'running' } as Run);
      return outcome({ runId: `child-${key}`, summary: key, filesChanged: 1, projectId: key });
    });
    await h.service.launch('wf-cross', { prompt: 'p' } as never);
    await flush();

    const run = h.workflowRuns.rows[0];
    expect(run.status).toBe('succeeded');
    // No single review worktree for cross_repo.
    expect(run.reviewWorktree).toBeFalsy();
    // Each child run settled by diff: with files changed → awaiting_review.
    expect(h.runs.rows.every((r) => r.status === 'awaiting_review')).toBe(true);
  });

  it('settles a clean child run to succeeded (no diff)', async () => {
    h.workflows.rows.push(
      crossRepoWorkflow({
        config: { promptTemplate: 'p', targeting: { projectIds: ['p1'] } },
      } as never),
    );
    h.projects.rows.push({ id: 'p1', name: 'P1' } as Project);
    h.runService.runToCompletion.mockImplementation(async (spec: never, opts: never) => {
      const key = (opts as { stepKey?: string }).stepKey;
      h.runs.rows.push({ id: `child-${key}`, status: 'running' } as Run);
      return outcome({ runId: `child-${key}`, summary: key, filesChanged: 0 });
    });
    await h.service.launch('wf-cross', { prompt: 'p' } as never);
    await flush();
    expect(h.runs.rows[0].status).toBe('succeeded');
  });

  it('fails the workflow when one repo fails', async () => {
    h.workflows.rows.push(crossRepoWorkflow());
    h.projects.rows.push({ id: 'p1', name: 'P1' } as Project, { id: 'p2', name: 'P2' } as Project);
    h.runService.runToCompletion.mockImplementation(async (spec: never, opts: never) => {
      const key = (opts as { stepKey?: string }).stepKey;
      if (key === 'p2') return outcome({ runId: 'child-p2', status: 'failed' });
      h.runs.rows.push({ id: `child-${key}`, status: 'running' } as Run);
      return outcome({ runId: `child-${key}`, summary: key, filesChanged: 1 });
    });
    await h.service.launch('wf-cross', { prompt: 'p' } as never);
    await flush();
    expect(h.workflowRuns.rows[0].status).toBe('failed');
    expect(h.workflowRuns.rows[0].error).toContain('one or more repos failed');
  });

  it('fails the workflow when no target projects match', async () => {
    h.workflows.rows.push(
      crossRepoWorkflow({ config: { promptTemplate: 'p', targeting: { tag: 'none' } } } as never),
    );
    // No projects → resolveTargets returns [].
    await h.service.launch('wf-cross', { prompt: 'p' } as never);
    await flush();
    expect(h.workflowRuns.rows[0].status).toBe('failed');
    expect(h.workflowRuns.rows[0].error).toContain('no target projects matched');
  });

  it('resolves targeting by tag', async () => {
    h.workflows.rows.push(
      crossRepoWorkflow({ config: { promptTemplate: 'p', targeting: { tag: 'svc' } } } as never),
    );
    h.projects.rows.push(
      { id: 'p1', name: 'P1', tags: ['svc'] } as Project,
      { id: 'p2', name: 'P2', tags: ['web'] } as Project,
    );
    h.runService.runToCompletion.mockImplementation(async (spec: never, opts: never) => {
      const key = (opts as { stepKey?: string }).stepKey;
      h.runs.rows.push({ id: `child-${key}`, status: 'running' } as Run);
      return outcome({ runId: `child-${key}`, summary: key, filesChanged: 0 });
    });
    await h.service.launch('wf-cross', { prompt: 'p' } as never);
    await flush();
    // Only the tagged project p1 got a step row.
    const keys = h.stepRuns.rows.map((s) => s.key);
    expect(keys).toEqual(['p1']);
  });
});

/* --------------------------------------------------------------------------
 * review actions: approve / reject / cancel
 * ------------------------------------------------------------------------ */

describe('WorkflowService.approve', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await makeHarness();
  });

  it('merges the review worktree and marks the run succeeded', async () => {
    h.workflowRuns.rows.push({
      id: 'r1',
      status: 'awaiting_review',
      reviewWorktree: { path: 'w1', branch: 'b', baseSha: 's', projectId: 'proj-1' },
    } as WorkflowRun);
    const run = await h.service.approve('r1');
    expect(h.review.reviewMerge).toHaveBeenCalled();
    expect(run.status).toBe('succeeded');
    expect(run.reviewWorktree).toBeNull();
  });

  it('throws when the run is not awaiting review', async () => {
    h.workflowRuns.rows.push({ id: 'r1', status: 'running' } as WorkflowRun);
    await expect(h.service.approve('r1')).rejects.toThrow('not awaiting review');
  });

  it('throws when there is no review worktree to merge', async () => {
    h.workflowRuns.rows.push({
      id: 'r1',
      status: 'awaiting_review',
      reviewWorktree: null,
    } as WorkflowRun);
    await expect(h.service.approve('r1')).rejects.toThrow('no review worktree');
  });

  it('throws NotFound for a missing run', async () => {
    await expect(h.service.approve('nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('WorkflowService.reject', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await makeHarness();
  });

  it('discards the review worktree and marks cancelled with reason', async () => {
    h.workflowRuns.rows.push({
      id: 'r1',
      status: 'awaiting_review',
      reviewWorktree: { path: 'w1', branch: 'b', baseSha: 's', projectId: 'proj-1' },
    } as WorkflowRun);
    const run = await h.service.reject('r1');
    expect(h.review.reviewDiscard).toHaveBeenCalledWith({ path: 'w1' });
    expect(run.status).toBe('cancelled');
    expect(run.error).toBe('rejected by reviewer');
    expect(run.reviewWorktree).toBeNull();
  });

  it('still cancels when there is no review worktree', async () => {
    h.workflowRuns.rows.push({ id: 'r1', status: 'running' } as WorkflowRun);
    const run = await h.service.reject('r1');
    expect(h.review.reviewDiscard).not.toHaveBeenCalled();
    expect(run.status).toBe('cancelled');
  });
});

describe('WorkflowService.cancel', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await makeHarness();
  });

  it('cancels running step runs, discards review worktree, marks cancelled', async () => {
    h.workflowRuns.rows.push({
      id: 'r1',
      status: 'running',
      reviewWorktree: { path: 'w1', branch: 'b', baseSha: 's', projectId: 'proj-1' },
    } as WorkflowRun);
    h.stepRuns.rows.push(
      {
        id: 's1',
        workflowRunId: 'r1',
        key: 'a',
        status: 'running',
        runId: 'run-a',
      } as WorkflowStepRun,
      {
        id: 's2',
        workflowRunId: 'r1',
        key: 'b',
        status: 'running',
        runId: null,
      } as WorkflowStepRun,
    );
    const run = await h.service.cancel('r1');
    // Cancels only the running step that has an underlying run id.
    expect(h.runService.cancel).toHaveBeenCalledWith('run-a');
    expect(h.runService.cancel).toHaveBeenCalledTimes(1);
    // Both running steps marked failed/cancelled.
    expect(h.stepRuns.rows.every((s) => s.status === 'failed')).toBe(true);
    expect(h.stepRuns.rows.every((s) => s.error === 'cancelled')).toBe(true);
    expect(h.review.reviewDiscard).toHaveBeenCalledWith({ path: 'w1' });
    expect(run.status).toBe('cancelled');
    expect(run.error).toBe('cancelled by user');
  });

  it('throws NotFound for a missing run', async () => {
    await expect(h.service.cancel('nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});

/* --------------------------------------------------------------------------
 * list helpers
 * ------------------------------------------------------------------------ */

describe('WorkflowService list helpers', () => {
  let h: Harness;
  beforeEach(async () => {
    h = await makeHarness();
  });

  it('list returns workflows', async () => {
    h.workflows.rows.push(seqWorkflow());
    expect(await h.service.list()).toHaveLength(1);
  });

  it('listRuns returns workflow runs', async () => {
    h.workflowRuns.rows.push({ id: 'r1' } as WorkflowRun);
    expect(await h.service.listRuns()).toHaveLength(1);
  });
});
