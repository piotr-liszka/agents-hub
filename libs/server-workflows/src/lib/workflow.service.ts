import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { In, Repository } from 'typeorm';
import {
  WORKFLOW_STATUS,
  type WorkflowStatusBusMessage,
} from '@agents-hub/shared';
import {
  CrossRepoConfig,
  FanOutConfig,
  Project,
  Run,
  SequentialConfig,
  Workflow,
  WorkflowConfig,
  WorkflowContext,
  WorkflowKind,
  WorkflowReviewWorktree,
  WorkflowRun,
  WorkflowRunInput,
  WorkflowStepRun,
} from '@agents-hub/server-database';
import { WorktreeService } from '@agents-hub/server-worktrees';
import {
  ReviewService,
  RunService,
  RunSupportService,
  type ProvidedWorktree,
  type RunSpec,
  type RunToCompletionResult,
} from '@agents-hub/server-runs';
import { CreateWorkflowDto } from './create-workflow.dto';
import { UpdateWorkflowDto } from './update-workflow.dto';
import { LaunchWorkflowDto } from './launch-workflow.dto';
import { render, runPool } from './workflow.util';

/** A workflow run enriched with its step runs + denormalized workflow fields. */
export interface WorkflowRunDetail extends WorkflowRun {
  steps: WorkflowStepRun[];
  workflowName: string | null;
  workflowKind: WorkflowKind | null;
}

@Injectable()
export class WorkflowService {
  private readonly logger = new Logger(WorkflowService.name);

  constructor(
    @InjectRepository(Workflow) private readonly workflows: Repository<Workflow>,
    @InjectRepository(WorkflowRun)
    private readonly workflowRuns: Repository<WorkflowRun>,
    @InjectRepository(WorkflowStepRun)
    private readonly stepRuns: Repository<WorkflowStepRun>,
    @InjectRepository(Project) private readonly projects: Repository<Project>,
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    private readonly runService: RunService,
    private readonly worktrees: WorktreeService,
    private readonly support: RunSupportService,
    private readonly review: ReviewService,
    private readonly bus: EventEmitter2,
  ) {}

  // --- template CRUD ------------------------------------------------------

  async create(dto: CreateWorkflowDto): Promise<Workflow> {
    this.validateConfig(dto.kind, dto.config);
    return this.workflows.save(
      this.workflows.create({
        name: dto.name,
        kind: dto.kind,
        config: dto.config,
        description: dto.description ?? null,
        defaultBackendId: dto.defaultBackendId ?? null,
        concurrencyLimit: dto.concurrencyLimit ?? 3,
      }),
    );
  }

  list(): Promise<Workflow[]> {
    return this.workflows.find({ order: { createdAt: 'DESC' } });
  }

  async get(id: string): Promise<Workflow> {
    const workflow = await this.workflows.findOne({ where: { id } });
    if (!workflow) {
      throw new NotFoundException(`Workflow not found: ${id}`);
    }
    return workflow;
  }

  async update(id: string, dto: UpdateWorkflowDto): Promise<Workflow> {
    const workflow = await this.get(id);
    if (dto.config !== undefined) {
      this.validateConfig(workflow.kind, dto.config);
      workflow.config = dto.config;
    }
    if (dto.name !== undefined) workflow.name = dto.name;
    if (dto.description !== undefined) workflow.description = dto.description;
    if (dto.defaultBackendId !== undefined) {
      workflow.defaultBackendId = dto.defaultBackendId;
    }
    if (dto.concurrencyLimit !== undefined) {
      workflow.concurrencyLimit = dto.concurrencyLimit;
    }
    return this.workflows.save(workflow);
  }

  async remove(id: string): Promise<void> {
    const workflow = await this.get(id);
    await this.workflows.remove(workflow);
  }

  // --- run queries --------------------------------------------------------

  listRuns(): Promise<WorkflowRun[]> {
    return this.workflowRuns.find({ order: { createdAt: 'DESC' }, take: 200 });
  }

  async getRun(runId: string): Promise<WorkflowRunDetail> {
    const workflowRun = await this.workflowRuns.findOne({ where: { id: runId } });
    if (!workflowRun) {
      throw new NotFoundException(`Workflow run not found: ${runId}`);
    }
    const steps = await this.stepRuns.find({
      where: { workflowRunId: runId },
      order: { createdAt: 'ASC' },
    });
    const workflow = await this.workflows.findOne({
      where: { id: workflowRun.workflowId },
    });
    return Object.assign(workflowRun, {
      steps,
      workflowName: workflow?.name ?? null,
      workflowKind: workflow?.kind ?? null,
    });
  }

  // --- launch -------------------------------------------------------------

  /**
   * Create a WorkflowRun + its WorkflowStepRun rows from the template config,
   * kick off execution fire-and-forget, and return the persisted WorkflowRun.
   */
  async launch(workflowId: string, dto: LaunchWorkflowDto): Promise<WorkflowRun> {
    const workflow = await this.get(workflowId);
    const input: WorkflowRunInput = {
      prompt: dto.prompt,
      projectId: dto.projectId,
    };

    if (
      (workflow.kind === 'sequential' || workflow.kind === 'fan_out') &&
      !input.projectId
    ) {
      throw new BadRequestException(
        `Workflow kind '${workflow.kind}' requires input.projectId`,
      );
    }

    const workflowRun = await this.workflowRuns.save(
      this.workflowRuns.create({
        workflowId: workflow.id,
        status: 'running',
        input,
        projectId: input.projectId ?? null,
        context: { steps: {} },
        startedAt: new Date(),
      }),
    );

    // Pre-create the step rows so the UI can render the plan immediately.
    await this.createStepRows(workflow, workflowRun, input);

    this.emitStatus(workflowRun);

    // Fire-and-forget: don't block the HTTP response on the agent processes.
    void this.execute(workflow, workflowRun).catch(async (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Workflow run ${workflowRun.id} failed: ${message}`);
      await this.failRun(workflowRun.id, message).catch(() => undefined);
    });

    return workflowRun;
  }

  /** Pre-create the step rows (status 'pending') for a freshly launched run. */
  private async createStepRows(
    workflow: Workflow,
    workflowRun: WorkflowRun,
    input: WorkflowRunInput,
  ): Promise<void> {
    if (workflow.kind === 'sequential') {
      const config = workflow.config as SequentialConfig;
      let prevKey: string | null = null;
      for (const step of config.steps) {
        await this.stepRuns.save(
          this.stepRuns.create({
            workflowRunId: workflowRun.id,
            key: step.key,
            label: step.label ?? null,
            status: 'pending',
            dependsOn: prevKey ? [prevKey] : [],
          }),
        );
        prevKey = step.key;
      }
    } else if (workflow.kind === 'fan_out') {
      const config = workflow.config as FanOutConfig;
      const candidateKeys: string[] = [];
      for (let i = 0; i < config.n; i++) {
        const key = `candidate-${i + 1}`;
        candidateKeys.push(key);
        await this.stepRuns.save(
          this.stepRuns.create({
            workflowRunId: workflowRun.id,
            key,
            label: `Candidate ${i + 1}`,
            status: 'pending',
            dependsOn: [],
          }),
        );
      }
      await this.stepRuns.save(
        this.stepRuns.create({
          workflowRunId: workflowRun.id,
          key: 'judge',
          label: 'Judge',
          status: 'pending',
          dependsOn: candidateKeys,
        }),
      );
    } else {
      // cross_repo: one step per resolved target project. Key by project.id
      // (stable + unique) — project.name is NOT unique. Display name → label.
      const config = workflow.config as CrossRepoConfig;
      const projects = await this.resolveTargets(config);
      for (const project of projects) {
        await this.stepRuns.save(
          this.stepRuns.create({
            workflowRunId: workflowRun.id,
            key: project.id,
            label: project.name,
            status: 'pending',
            dependsOn: [],
          }),
        );
      }
    }
  }

  // --- execution dispatch -------------------------------------------------

  private async execute(workflow: Workflow, workflowRun: WorkflowRun): Promise<void> {
    switch (workflow.kind) {
      case 'sequential':
        await this.executeSequential(workflow, workflowRun);
        break;
      case 'fan_out':
        await this.executeFanOut(workflow, workflowRun);
        break;
      case 'cross_repo':
        await this.executeCrossRepo(workflow, workflowRun);
        break;
      default:
        throw new BadRequestException(`Unknown workflow kind: ${workflow.kind}`);
    }
  }

  // --- SEQUENTIAL ---------------------------------------------------------

  private async executeSequential(
    workflow: Workflow,
    workflowRun: WorkflowRun,
  ): Promise<void> {
    const config = workflow.config as SequentialConfig;
    const input = workflowRun.input;
    const projectId = input.projectId as string;
    const project = await this.support.requireProject(projectId);
    const settings = await this.support.requireSettings();

    // ONE shared worktree for all steps.
    const created = await this.worktrees.create(project.absPath, workflowRun.id, {
      worktreesRoot: settings.worktreesRoot,
      baseBranch: project.defaultBranch ?? undefined,
    });
    const worktree: ProvidedWorktree = {
      path: created.path,
      branch: created.branch,
      baseSha: created.baseSha,
    };

    const context: WorkflowContext = workflowRun.context ?? { steps: {} };
    let failed = false;

    for (const step of config.steps) {
      const stepRun = await this.findStep(workflowRun.id, step.key);
      const backendId = await this.resolveBackendId(
        step.backendId ?? workflow.defaultBackendId,
      );
      const prompt = render(step.promptTemplate, { input, context });

      await this.markStepRunning(stepRun);
      try {
        const spec: RunSpec = {
          projectId,
          backendId,
          prompt,
          permissionProfileId: step.permissionProfileId,
        };
        const outcome = await this.runService.runToCompletion(spec, {
          worktree,
          finalizeStatus: false,
          workflowRunId: workflowRun.id,
          stepKey: step.key,
        });
        if (outcome.run.status === 'failed') {
          await this.markStepFailed(stepRun, outcome);
          failed = true;
          break;
        }
        this.accumulate(context, step.key, outcome);
        await this.markStepSucceeded(stepRun, outcome);
        workflowRun.context = context;
        await this.workflowRuns.save(workflowRun);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await this.markStepFailed(stepRun, undefined, message);
        failed = true;
        break;
      }
    }

    if (failed) {
      // Mark any remaining pending steps as skipped, tear down worktree.
      await this.skipPending(workflowRun.id);
      await this.worktrees.remove(worktree.path).catch(() => undefined);
      await this.finishRun(workflowRun, 'failed', 'a step failed');
      return;
    }

    // Diff the shared worktree to decide review vs. clean success.
    const diff = await this.worktrees.diff(worktree.path, worktree.baseSha);
    if (diff.filesChanged > 0) {
      workflowRun.reviewWorktree = {
        path: worktree.path,
        branch: worktree.branch,
        baseSha: worktree.baseSha,
        projectId,
      } satisfies WorkflowReviewWorktree;
      await this.finishRun(workflowRun, 'awaiting_review');
    } else {
      await this.worktrees.remove(worktree.path).catch(() => undefined);
      await this.finishRun(workflowRun, 'succeeded');
    }
  }

  // --- FAN_OUT ------------------------------------------------------------

  private async executeFanOut(
    workflow: Workflow,
    workflowRun: WorkflowRun,
  ): Promise<void> {
    const config = workflow.config as FanOutConfig;
    const input = workflowRun.input;
    const projectId = input.projectId as string;
    const project = await this.support.requireProject(projectId);
    const settings = await this.support.requireSettings();
    const context: WorkflowContext = workflowRun.context ?? { steps: {} };

    const implBackendId = await this.resolveBackendId(
      config.backendId ?? workflow.defaultBackendId,
    );

    // N parallel implementation runs, each in its OWN worktree.
    const candidateKeys = Array.from({ length: config.n }, (_, i) => `candidate-${i + 1}`);
    const implPrompt = render(config.implementPromptTemplate, { input, context });

    interface Candidate {
      key: string;
      worktree: ProvidedWorktree;
      outcome: RunToCompletionResult;
      filesChanged: number;
    }

    const candidates = await runPool<string, Candidate | null>(
      candidateKeys,
      workflow.concurrencyLimit,
      async (key) => {
        const stepRun = await this.findStep(workflowRun.id, key);
        // Each candidate gets a distinct worktree keyed by candidate id.
        const created = await this.worktrees.create(
          project.absPath,
          `${workflowRun.id}-${key}`,
          {
            worktreesRoot: settings.worktreesRoot,
            baseBranch: project.defaultBranch ?? undefined,
          },
        );
        const worktree: ProvidedWorktree = {
          path: created.path,
          branch: created.branch,
          baseSha: created.baseSha,
        };
        await this.markStepRunning(stepRun);
        try {
          const outcome = await this.runService.runToCompletion(
            { projectId, backendId: implBackendId, prompt: implPrompt, permissionProfileId: config.permissionProfileId },
            { worktree, finalizeStatus: false, workflowRunId: workflowRun.id, stepKey: key },
          );
          if (outcome.run.status === 'failed') {
            await this.markStepFailed(stepRun, outcome);
            await this.worktrees.remove(worktree.path).catch(() => undefined);
            return null;
          }
          const filesChanged = outcome.diff?.filesChanged ?? 0;
          this.accumulate(context, key, outcome, worktree);
          await this.markStepSucceeded(stepRun, outcome, worktree);
          return { key, worktree, outcome, filesChanged };
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          await this.markStepFailed(stepRun, undefined, message);
          await this.worktrees.remove(worktree.path).catch(() => undefined);
          return null;
        }
      },
    );

    const live = candidates.filter((c): c is Candidate => c !== null);
    workflowRun.context = context;
    await this.workflowRuns.save(workflowRun);

    if (live.length === 0) {
      await this.skipPending(workflowRun.id);
      await this.finishRun(workflowRun, 'failed', 'all candidate steps failed');
      return;
    }

    // From here on the live candidate worktrees are still on disk. If the
    // judge/winner-selection block throws BEFORE one is handed off to review,
    // they would leak — so guard the whole block and remove every created
    // candidate worktree on a throw before re-raising to the launch handler.
    try {
      // Judge step: a read-only/plan run that inspects candidate summaries+stats.
      const judgeStep = await this.findStep(workflowRun.id, 'judge');
      const judgeBackendId = await this.resolveBackendId(
        config.judge.backendId ?? config.backendId ?? workflow.defaultBackendId,
      );
      const candidateBlock = live
        .map(
          (c) =>
            `- ${c.key}: ${c.filesChanged} file(s) changed, +${c.outcome.diff?.insertions ?? 0}/-${c.outcome.diff?.deletions ?? 0}. Summary: ${c.outcome.run.summary ?? '(none)'}`,
        )
        .join('\n');
      const judgePrompt = `${render(config.judge.promptTemplate, { input, context })}\n\nCandidates:\n${candidateBlock}\n\nReply with the winning candidate key (one of: ${live
        .map((c) => c.key)
        .join(', ')}).`;

      let judgeText = '';
      await this.markStepRunning(judgeStep);
      try {
        // Judge runs in the project's own NEW worktree (read-only/plan: no edits).
        const judgeOutcome = await this.runService.runToCompletion(
          { projectId, backendId: judgeBackendId, prompt: judgePrompt, permissionMode: 'plan' },
          { finalizeStatus: false, workflowRunId: workflowRun.id, stepKey: 'judge' },
        );
        judgeText = judgeOutcome.run.summary ?? '';
        this.accumulate(context, 'judge', judgeOutcome);
        await this.markStepSucceeded(judgeStep, judgeOutcome);
        // Tear down the judge's throwaway worktree (it should be empty/plan-only).
        if (judgeOutcome.run.isolation?.worktreePath) {
          await this.worktrees
            .remove(judgeOutcome.run.isolation.worktreePath)
            .catch(() => undefined);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await this.markStepFailed(judgeStep, undefined, message);
        // Judge failure is non-fatal; fall through to the fallback winner pick.
      }

      workflowRun.context = context;
      await this.workflowRuns.save(workflowRun);

      // Parse the winner key from the judge text; fall back to the largest
      // non-empty diff, else the first live candidate.
      const winner = this.pickWinner(judgeText, live);

      // Keep the winner's worktree for review, remove the losers'.
      for (const c of live) {
        if (c.key !== winner.key) {
          await this.worktrees.remove(c.worktree.path).catch(() => undefined);
        }
      }

      workflowRun.reviewWorktree = {
        path: winner.worktree.path,
        branch: winner.worktree.branch,
        baseSha: winner.worktree.baseSha,
        projectId,
      } satisfies WorkflowReviewWorktree;
      await this.finishRun(workflowRun, 'awaiting_review');
    } catch (err) {
      // Selection failed before a winner was handed to review: remove every
      // candidate worktree we created so none leak, then re-raise.
      for (const c of live) {
        await this.worktrees.remove(c.worktree.path).catch(() => undefined);
      }
      throw err;
    }
  }

  private pickWinner<T extends { key: string; filesChanged: number }>(
    judgeText: string,
    live: T[],
  ): T {
    const text = (judgeText ?? '').toLowerCase();
    // Prefer an explicit key mention in the judge output.
    const mentioned = live.find((c) => text.includes(c.key.toLowerCase()));
    if (mentioned) return mentioned;
    // Fallback: largest non-empty diff.
    const byDiff = [...live]
      .filter((c) => c.filesChanged > 0)
      .sort((a, b) => b.filesChanged - a.filesChanged);
    if (byDiff.length > 0) return byDiff[0];
    // Last resort: first live candidate.
    return live[0];
  }

  // --- CROSS_REPO ---------------------------------------------------------

  private async executeCrossRepo(
    workflow: Workflow,
    workflowRun: WorkflowRun,
  ): Promise<void> {
    const config = workflow.config as CrossRepoConfig;
    const input = workflowRun.input;
    const context: WorkflowContext = workflowRun.context ?? { steps: {} };
    const projects = await this.resolveTargets(config);

    if (projects.length === 0) {
      await this.finishRun(workflowRun, 'failed', 'no target projects matched');
      return;
    }

    const backendId = await this.resolveBackendId(
      config.backendId ?? workflow.defaultBackendId,
    );
    const prompt = render(config.promptTemplate, { input, context });

    const results = await runPool<Project, boolean>(
      projects,
      workflow.concurrencyLimit,
      async (project) => {
        const stepRun = await this.findStep(workflowRun.id, project.id);
        await this.markStepRunning(stepRun);
        try {
          // Each repo: its OWN new worktree, finalizeStatus:false; we then set
          // the child Run's terminal status by diff so it shows individually.
          const outcome = await this.runService.runToCompletion(
            { projectId: project.id, backendId, prompt, permissionProfileId: config.permissionProfileId },
            { finalizeStatus: false, workflowRunId: workflowRun.id, stepKey: project.id },
          );
          if (outcome.run.status === 'failed') {
            await this.markStepFailed(stepRun, outcome);
            return false;
          }
          this.accumulate(context, project.id, outcome);
          await this.markStepSucceeded(stepRun, outcome);
          // Settle the child run so it appears terminal in the runs list:
          // awaiting_review when it changed files, else succeeded.
          const child = await this.runs.findOne({ where: { id: outcome.run.id } });
          if (child) {
            child.status = (outcome.diff?.filesChanged ?? 0) > 0 ? 'awaiting_review' : 'succeeded';
            await this.runs.save(child);
          }
          return true;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          await this.markStepFailed(stepRun, undefined, message);
          return false;
        }
      },
    );

    workflowRun.context = context;
    await this.workflowRuns.save(workflowRun);

    const allOk = results.every((ok) => ok);
    await this.finishRun(
      workflowRun,
      allOk ? 'succeeded' : 'failed',
      allOk ? undefined : 'one or more repos failed',
    );
  }

  // --- review actions -----------------------------------------------------

  /** Approve: commit + merge the reviewWorktree into its project, succeed. */
  async approve(workflowRunId: string): Promise<WorkflowRun> {
    const workflowRun = await this.requireRun(workflowRunId);
    if (workflowRun.status !== 'awaiting_review') {
      throw new BadRequestException(
        `Workflow run ${workflowRunId} is not awaiting review (status: ${workflowRun.status})`,
      );
    }
    const review = workflowRun.reviewWorktree;
    if (!review) {
      throw new BadRequestException(
        `Workflow run ${workflowRunId} has no review worktree to merge`,
      );
    }
    const project = await this.support.requireProject(review.projectId);
    await this.review.reviewMerge(
      { path: review.path, branch: review.branch, baseSha: review.baseSha },
      project.absPath,
      'merge',
      `agents-hub workflow ${workflowRunId}`,
    );
    workflowRun.reviewWorktree = null;
    return this.finishRun(workflowRun, 'succeeded');
  }

  /** Reject: discard the reviewWorktree, mark cancelled (rejected). */
  async reject(workflowRunId: string): Promise<WorkflowRun> {
    const workflowRun = await this.requireRun(workflowRunId);
    if (workflowRun.reviewWorktree) {
      await this.review.reviewDiscard({ path: workflowRun.reviewWorktree.path });
      workflowRun.reviewWorktree = null;
    }
    return this.finishRun(workflowRun, 'cancelled', 'rejected by reviewer');
  }

  /** Cancel: cancel any running step runs + mark the workflow cancelled. */
  async cancel(workflowRunId: string): Promise<WorkflowRun> {
    const workflowRun = await this.requireRun(workflowRunId);
    const steps = await this.stepRuns.find({
      where: { workflowRunId, status: 'running' },
    });
    for (const step of steps) {
      if (step.runId) {
        await this.runService.cancel(step.runId).catch(() => undefined);
      }
      step.status = 'failed';
      step.error = 'cancelled';
      step.endedAt = new Date();
      await this.stepRuns.save(step);
    }
    if (workflowRun.reviewWorktree) {
      await this.review.reviewDiscard({ path: workflowRun.reviewWorktree.path });
      workflowRun.reviewWorktree = null;
    }
    return this.finishRun(workflowRun, 'cancelled', 'cancelled by user');
  }

  // --- helpers ------------------------------------------------------------

  private accumulate(
    context: WorkflowContext,
    key: string,
    outcome: RunToCompletionResult,
    worktree?: ProvidedWorktree,
  ): void {
    const text = outcome.run.summary ?? outcome.result.finalText ?? '';
    context.steps[key] = {
      runId: outcome.run.id,
      summary: text,
      lastText: text,
      diffStats: outcome.diff
        ? {
            filesChanged: outcome.diff.filesChanged,
            insertions: outcome.diff.insertions,
            deletions: outcome.diff.deletions,
          }
        : undefined,
    };
    void worktree; // worktree captured on the StepRun.result, not the context
  }

  private async markStepRunning(step: WorkflowStepRun): Promise<void> {
    step.status = 'running';
    step.startedAt = new Date();
    await this.stepRuns.save(step);
  }

  private async markStepSucceeded(
    step: WorkflowStepRun,
    outcome: RunToCompletionResult,
    worktree?: ProvidedWorktree,
  ): Promise<void> {
    const text = outcome.run.summary ?? outcome.result.finalText ?? '';
    step.status = 'succeeded';
    step.runId = outcome.run.id;
    step.endedAt = new Date();
    step.result = {
      summary: text,
      lastText: text,
      diffStats: outcome.diff
        ? {
            filesChanged: outcome.diff.filesChanged,
            insertions: outcome.diff.insertions,
            deletions: outcome.diff.deletions,
          }
        : undefined,
      worktree: worktree
        ? {
            path: worktree.path,
            branch: worktree.branch,
            baseSha: worktree.baseSha,
            projectId: outcome.run.projectId,
          }
        : undefined,
    };
    await this.stepRuns.save(step);
  }

  private async markStepFailed(
    step: WorkflowStepRun,
    outcome?: RunToCompletionResult,
    message?: string,
  ): Promise<void> {
    step.status = 'failed';
    if (outcome) step.runId = outcome.run.id;
    step.endedAt = new Date();
    step.error = message ?? outcome?.run.error ?? 'step failed';
    await this.stepRuns.save(step);
  }

  /** Mark all not-yet-terminal step rows as skipped (after a failure). */
  private async skipPending(workflowRunId: string): Promise<void> {
    const pending = await this.stepRuns.find({
      where: { workflowRunId, status: In(['pending']) },
    });
    for (const step of pending) {
      step.status = 'skipped';
      await this.stepRuns.save(step);
    }
  }

  private async findStep(
    workflowRunId: string,
    key: string,
  ): Promise<WorkflowStepRun> {
    const step = await this.stepRuns.findOne({ where: { workflowRunId, key } });
    if (!step) {
      throw new Error(`Step run not found: ${workflowRunId}/${key}`);
    }
    return step;
  }

  /** Resolve cross_repo targeting → projects (tag match, then explicit ids). */
  private async resolveTargets(config: CrossRepoConfig): Promise<Project[]> {
    const targeting = config.targeting ?? {};
    if (targeting.projectIds?.length) {
      return this.projects.find({ where: { id: In(targeting.projectIds) } });
    }
    if (targeting.tag) {
      const all = await this.projects.find();
      return all.filter((p) => Array.isArray(p.tags) && p.tags.includes(targeting.tag as string));
    }
    return [];
  }

  /**
   * Resolve an explicit backend id (or the default/first-enabled fallback) to
   * a concrete backend id via the shared {@link RunSupportService}.
   */
  private async resolveBackendId(
    backendId: string | null | undefined,
  ): Promise<string> {
    const backend = await this.support.resolveBackend(backendId);
    return backend.id;
  }

  private async requireRun(id: string): Promise<WorkflowRun> {
    const run = await this.workflowRuns.findOne({ where: { id } });
    if (!run) {
      throw new NotFoundException(`Workflow run not found: ${id}`);
    }
    return run;
  }

  /** Persist a terminal/transition status + timestamps, then emit. */
  private async finishRun(
    workflowRun: WorkflowRun,
    status: WorkflowRun['status'],
    error?: string,
  ): Promise<WorkflowRun> {
    workflowRun.status = status;
    if (error) workflowRun.error = error;
    if (status !== 'running' && status !== 'awaiting_review') {
      workflowRun.endedAt = new Date();
    }
    const saved = await this.workflowRuns.save(workflowRun);
    this.emitStatus(saved);
    return saved;
  }

  private async failRun(id: string, message: string): Promise<void> {
    const run = await this.workflowRuns.findOne({ where: { id } });
    if (!run) return;
    await this.skipPending(id).catch(() => undefined);
    await this.finishRun(run, 'failed', message);
  }

  private emitStatus(workflowRun: WorkflowRun): void {
    this.bus.emit(WORKFLOW_STATUS, {
      workflowRunId: workflowRun.id,
      status: workflowRun.status,
      workflowRun,
    } satisfies WorkflowStatusBusMessage<WorkflowRun>);
  }

  /** Structural validation of the kind-specific config at create/update time. */
  private validateConfig(kind: WorkflowKind, config: WorkflowConfig): void {
    if (kind === 'sequential') {
      const c = config as SequentialConfig;
      if (!Array.isArray(c.steps) || c.steps.length === 0) {
        throw new BadRequestException('sequential config requires non-empty steps[]');
      }
      const keys = new Set<string>();
      for (const step of c.steps) {
        if (!step.key || !step.promptTemplate) {
          throw new BadRequestException('each sequential step needs key + promptTemplate');
        }
        if (keys.has(step.key)) {
          throw new BadRequestException(`duplicate sequential step key: ${step.key}`);
        }
        keys.add(step.key);
      }
    } else if (kind === 'fan_out') {
      const c = config as FanOutConfig;
      if (!Number.isInteger(c.n) || c.n < 1) {
        throw new BadRequestException('fan_out config requires n >= 1');
      }
      if (!c.implementPromptTemplate) {
        throw new BadRequestException('fan_out config requires implementPromptTemplate');
      }
      if (!c.judge?.promptTemplate) {
        throw new BadRequestException('fan_out config requires judge.promptTemplate');
      }
    } else if (kind === 'cross_repo') {
      const c = config as CrossRepoConfig;
      if (!c.promptTemplate) {
        throw new BadRequestException('cross_repo config requires promptTemplate');
      }
      if (!c.targeting?.tag && !c.targeting?.projectIds?.length) {
        throw new BadRequestException(
          'cross_repo config requires targeting.tag or targeting.projectIds',
        );
      }
    } else {
      throw new BadRequestException(`Unknown workflow kind: ${kind}`);
    }
  }
}
