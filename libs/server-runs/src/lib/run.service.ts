import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { In, Repository } from 'typeorm';
import {
  RUN_EVENT,
  RUN_STATUS,
  type AgentEvent,
  type MediaArtifactKind,
  type RunEventBusMessage,
  type RunMediaItem,
  type RunPhase,
  type RunStatusBusMessage,
  type TwoStepConfig,
  type TwoStepPhaseConfig,
} from '@agents-hub/shared';
import {
  AgentBackend,
  Artifact,
  type IsolationMode,
  PermissionProfile,
  Project,
  Run,
  RunEvent,
  Schedule,
} from '@agents-hub/server-database';
import type { AgentKind } from '@agents-hub/server-database';
import type { ProjectPreview, RunResult } from '@agents-hub/shared';
import {
  AdapterRegistry,
  ProcessManager,
  toDockerSpawn,
  type RunRequest,
  type SpawnSpec,
} from '@agents-hub/server-runtime';
import { WorktreeService, type WorktreeDiff } from '@agents-hub/server-worktrees';
import { RecordingService } from '@agents-hub/server-recording';
import { ConcurrencyGate } from './concurrency-gate.service';
import { MergeGateService, type GateResult } from './merge-gate.service';
import { ReviewService } from './review.service';
import { RunSupportService } from './run-support.service';
import { SkillInjectorService } from './skill-injector.service';
import { LaunchRunDto } from './launch-run.dto';
import { ListRunsDto } from './list-runs.dto';

// Re-export so existing importers (controller, tests) keep their import site.
export type { GateResult } from './merge-gate.service';

/** Default docker image tag when `AGENTS_HUB_DOCKER_IMAGE` is unset. */
const DEFAULT_DOCKER_AGENT_IMAGE = 'agents-hub-agent';

/**
 * The host auth/config dir mounted read-only into the docker container per
 * backend kind, and the in-container CLI name to invoke. The host binPath does
 * not exist inside the image, so the container runs the CLI by name.
 */
const DOCKER_CLI_INFO: Record<AgentKind, { authDirs: string[]; innerCmd: string }> = {
  claude: { authDirs: ['.claude'], innerCmd: 'claude' },
  gemini: { authDirs: ['.gemini'], innerCmd: 'gemini' },
  'cursor-agent': { authDirs: ['.cursor', '.config/cursor'], innerCmd: 'cursor-agent' },
};

/**
 * Resolved per-run enforcement policy threaded into {@link RunService.drive}.
 * Tool lists come from the run's permission profile; caps merge the guest
 * Settings defaults with any per-run override.
 */
interface RunPolicy {
  allowTools?: string[];
  denyTools?: string[];
  maxWallClockSec: number;
  maxCostUsd: number;
}

/** A run enriched with denormalized project/backend display fields for lists. */
export type RunListItem = Run & {
  /** Display name of the run's project (null if the project is gone). */
  projectName: string | null;
  /** Kind of the run's backend, e.g. 'claude' (null if the backend is gone). */
  backendKind: string | null;
};

/** Paginated runs list response. */
export interface RunListResult {
  items: RunListItem[];
  total: number;
}

/** How a run was kicked off. */
export type RunTrigger = 'manual' | 'schedule' | 'webhook' | 'workflow';

/** Provenance options applied to a launched run (defaults to a manual run). */
export interface LaunchOptions {
  /** How the run was kicked off; defaults to 'manual'. */
  trigger?: RunTrigger;
  /** The schedule that spawned this run, if any. */
  scheduleId?: string | null;
}

/**
 * The launch fields a workflow step supplies. Mirrors {@link LaunchRunDto}; the
 * engine resolves backend/permission-profile the same way the manual path does.
 */
export interface RunSpec {
  projectId: string;
  backendId: string;
  prompt: string;
  model?: string;
  permissionMode?: string;
  permissionProfileId?: string;
  /** Per-run override of the wall-clock cap (seconds). */
  maxWallClockSec?: number;
  /** Per-run override of the cost cap (USD). */
  maxCostUsd?: number;
}

/** Provenance threaded into {@link RunService.createRun} from each entry point. */
export interface RunProvenance {
  /** How the run was kicked off; defaults to 'manual'. */
  trigger?: RunTrigger;
  /** The schedule that spawned this run, if any. */
  scheduleId?: string | null;
  /** The workflow run this step belongs to, if any. */
  workflowRunId?: string | null;
  /** The workflow step key this run fulfills, if any. */
  stepKey?: string | null;
}

/** The persisted run + its resolved project/backend/policy, ready to drive. */
interface PreparedRun {
  run: Run;
  project: Project;
  backend: AgentBackend;
  policy: RunPolicy;
}

/** An existing worktree a run should execute IN (shared-worktree pipelines). */
export interface ProvidedWorktree {
  path: string;
  branch: string;
  baseSha: string;
}

/** Options for the internal {@link RunService.drive} loop. */
interface DriveOpts {
  /** Run IN this worktree instead of creating one (caller owns its lifecycle). */
  providedWorktree?: ProvidedWorktree;
  /** When true settle to awaiting_review/succeeded; else just succeeded/failed. */
  finalizeStatus: boolean;
  /** Resolved enforcement policy (tool lists + caps). */
  policy: RunPolicy;
  /** Actual prompt to send the agent (defaults to `run.prompt`). */
  promptOverride?: string;
  /** Two-step phase tag — surfaced to the agent as `AGENTS_HUB_PHASE`. */
  phase?: RunPhase;
  /** Plan phase: worktree-relative path the agent writes the spec to. */
  specRelPath?: string;
  /** Plan phase: settle to `awaiting_plan_approval` (capturing the spec) on success. */
  planGate?: boolean;
}

/** Options for {@link RunService.runToCompletion}. */
export interface RunToCompletionOptions {
  /** Provenance trigger; defaults to 'workflow'. */
  trigger?: RunTrigger;
  /** The workflow run this step belongs to. */
  workflowRunId?: string | null;
  /** The workflow step key this run fulfills. */
  stepKey?: string | null;
  /**
   * Run IN this worktree instead of creating one. When supplied the worktree
   * is NOT created and NOT removed here (the caller owns its lifecycle).
   */
  worktree?: ProvidedWorktree;
  /**
   * When true (manual default) settle status to awaiting_review/succeeded/
   * failed as the manual path does. When false (engine-managed) only mark the
   * run succeeded/failed based on the agent result; the engine drives review.
   */
  finalizeStatus?: boolean;
}

/** Result of {@link RunService.runToCompletion}. */
export interface RunToCompletionResult {
  run: Run;
  result: RunResult;
  /** Computed diff of the worktree, when a worktree was involved. */
  diff?: WorktreeDiff & { branch: string; baseSha: string };
}

/** Shape returned by getDiff(): the patch plus the stored diff metadata. */
export interface RunDiff {
  patch: string;
  filesChanged?: number;
  insertions?: number;
  deletions?: number;
  branch?: string;
  baseSha?: string;
}

/** A resolved media file ready for the controller to stream. */
export interface RunMediaFile {
  path: string;
  filename: string;
  contentType: string;
}

/** The artifact kinds that are review media. */
const MEDIA_KINDS: readonly MediaArtifactKind[] = ['video', 'screenshot'];

/** Map a media file's extension to a Content-Type for inline playback. */
function mediaContentType(filename: string): string {
  switch (extname(filename).toLowerCase()) {
    case '.mp4':
      return 'video/mp4';
    case '.webm':
      return 'video/webm';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.gif':
      return 'image/gif';
    default:
      return 'application/octet-stream';
  }
}

@Injectable()
export class RunService {
  private readonly logger = new Logger(RunService.name);

  constructor(
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    @InjectRepository(RunEvent) private readonly events: Repository<RunEvent>,
    @InjectRepository(Artifact) private readonly artifacts: Repository<Artifact>,
    @InjectRepository(Project) private readonly projects: Repository<Project>,
    @InjectRepository(PermissionProfile)
    private readonly profiles: Repository<PermissionProfile>,
    @Inject(AdapterRegistry) private readonly registry: AdapterRegistry,
    @Inject(ProcessManager) private readonly processes: ProcessManager,
    private readonly worktrees: WorktreeService,
    private readonly support: RunSupportService,
    private readonly mergeGate: MergeGateService,
    private readonly review: ReviewService,
    private readonly skills: SkillInjectorService,
    private readonly concurrency: ConcurrencyGate,
    private readonly config: ConfigService,
    private readonly bus: EventEmitter2,
    private readonly recording: RecordingService,
  ) {}

  /**
   * Docker image used to run agent CLIs under `isolationMode='docker'`. The
   * image is expected to have the agent CLIs installed on PATH. Overridable via
   * `AGENTS_HUB_DOCKER_IMAGE` for local builds / alternate tags.
   */
  private get dockerAgentImage(): string {
    return this.config.get<string>('AGENTS_HUB_DOCKER_IMAGE') ?? DEFAULT_DOCKER_AGENT_IMAGE;
  }

  // --- queries ------------------------------------------------------------

  /**
   * Filtered + paginated runs, newest first, returned as `{ items, total }`.
   * Items are enriched with `projectName` + `backendKind` (resolved via small
   * in-memory lookup maps over the runs in the page — no per-row N+1).
   */
  async list(query: ListRunsDto = {}): Promise<RunListResult> {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const offset = Math.max(query.offset ?? 0, 0);

    const qb = this.runs.createQueryBuilder('r').orderBy('r.createdAt', 'DESC');
    if (query.status) qb.andWhere('r.status = :status', { status: query.status });
    if (query.projectId) qb.andWhere('r.projectId = :projectId', { projectId: query.projectId });
    if (query.backendId) qb.andWhere('r.backendId = :backendId', { backendId: query.backendId });
    qb.skip(offset).take(limit);

    const [runs, total] = await qb.getManyAndCount();

    // Resolve display fields with one query per dimension over the page's ids.
    const projectIds = [...new Set(runs.map((r) => r.projectId))];
    const backendIds = [...new Set(runs.map((r) => r.backendId))];
    const [projects, backends] = await Promise.all([
      projectIds.length
        ? this.projects.find({ where: { id: In(projectIds) } })
        : Promise.resolve<Project[]>([]),
      backendIds.length
        ? this.support.findBackendsByIds(backendIds)
        : Promise.resolve<AgentBackend[]>([]),
    ]);
    const projectName = new Map(projects.map((p) => [p.id, p.name]));
    const backendKind = new Map(backends.map((b) => [b.id, b.kind]));

    const items: RunListItem[] = runs.map((run) =>
      Object.assign(run, {
        projectName: projectName.get(run.projectId) ?? null,
        backendKind: backendKind.get(run.backendId) ?? null,
      }),
    );
    return { items, total };
  }

  async get(id: string): Promise<Run> {
    const run = await this.runs.findOne({ where: { id } });
    if (!run) {
      throw new NotFoundException(`Run not found: ${id}`);
    }
    return run;
  }

  /**
   * Persisted events for a run with seq > afterSeq, in stream order.
   * Default afterSeq is -1 so a fresh client (no cursor) receives every event
   * including the seq=0 `run_started`. Pass the last seq you have to page.
   */
  getEvents(id: string, afterSeq = -1): Promise<RunEvent[]> {
    return this.events
      .createQueryBuilder('e')
      .where('e.runId = :id', { id })
      .andWhere('e.seq > :afterSeq', { afterSeq })
      .orderBy('e.seq', 'ASC')
      .getMany();
  }

  /** Read the stored diff patch + metadata for a run (404 if none). */
  async getDiff(id: string): Promise<RunDiff> {
    const artifact = await this.artifacts.findOne({
      where: { runId: id, kind: 'diff' },
    });
    if (!artifact || !artifact.path) {
      throw new NotFoundException(`No diff artifact for run: ${id}`);
    }
    const patch = await readFile(artifact.path, 'utf8');
    return { patch, ...(artifact.meta as Record<string, unknown>) };
  }

  /**
   * List a run's review media (recorded video + screenshots), oldest first.
   * Each item's `url` streams the file via {@link getMediaFile}. 404 if the run
   * is missing; an empty array when nothing was recorded.
   */
  async listMedia(id: string): Promise<RunMediaItem[]> {
    await this.get(id);
    const rows = await this.artifacts.find({
      where: { runId: id, kind: In(MEDIA_KINDS as MediaArtifactKind[]) },
      order: { createdAt: 'ASC' },
    });
    return rows.map((a) => ({
      id: a.id,
      kind: a.kind as MediaArtifactKind,
      filename: (a.meta?.['filename'] as string) ?? (a.path ? basename(a.path) : a.id),
      url: `/api/runs/${encodeURIComponent(id)}/media/${encodeURIComponent(a.id)}`,
      meta: a.meta ?? {},
      createdAt: a.createdAt.toISOString(),
    }));
  }

  /**
   * Resolve a single media artifact's file for streaming. Only serves artifacts
   * that belong to the run AND are a media kind AND still exist on disk — so the
   * artifactId can't be used to read arbitrary files. 404 otherwise.
   */
  async getMediaFile(id: string, artifactId: string): Promise<RunMediaFile> {
    const artifact = await this.artifacts.findOne({ where: { id: artifactId, runId: id } });
    if (!artifact || !artifact.path || !MEDIA_KINDS.includes(artifact.kind as MediaArtifactKind)) {
      throw new NotFoundException(`No media artifact ${artifactId} for run ${id}`);
    }
    if (!existsSync(artifact.path)) {
      throw new NotFoundException(`Media file is missing for artifact ${artifactId}`);
    }
    const filename = (artifact.meta?.['filename'] as string) ?? basename(artifact.path);
    return { path: artifact.path, filename, contentType: mediaContentType(filename) };
  }

  /**
   * Read the on-disk JSONL event log for a run (404 if absent).
   * One JSON-encoded AgentEvent per line, in stream order.
   */
  async getLog(id: string): Promise<string> {
    // Ensure the run exists so we 404 consistently.
    await this.get(id);
    const settings = await this.support.requireSettings();
    const logPath = this.logPath(settings.runsRoot, id);
    if (!existsSync(logPath)) {
      throw new NotFoundException(`No log for run: ${id}`);
    }
    return readFile(logPath, 'utf8');
  }

  // --- lifecycle ----------------------------------------------------------

  /**
   * Create + persist a run, kick off execution fire-and-forget, and return
   * the saved run immediately so the HTTP call responds fast.
   *
   * `opts` tags the run's provenance (trigger + scheduleId). It defaults to a
   * manual run so the existing controller call site is unaffected.
   *
   * Top-level launches (manual + schedule) pass through the concurrency gate:
   * the run is persisted `queued` and only flips to `running` (and starts) once
   * a global + per-backend slot is free. The HTTP response still returns
   * immediately with the created run (which may be `queued`).
   */
  async launch(dto: LaunchRunDto, opts: LaunchOptions = {}): Promise<Run> {
    if (dto.mode === 'two_step') {
      return this.launchTwoStep(dto, opts);
    }
    const prepared = await this.createRun(dto, {
      trigger: opts.trigger ?? 'manual',
      scheduleId: opts.scheduleId ?? null,
    });
    const { run, project, backend, policy } = prepared;

    // Fire-and-forget: park behind the concurrency gate, then drive. The HTTP
    // response is the persisted run as-is (queued until a slot frees).
    void this.admitThenExecute(run, project, backend, policy).catch(async (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Run ${run.id} failed to execute: ${message}`);
      await this.failRun(run.id, message).catch(() => undefined);
    });

    return run;
  }

  // --- two-step (plan → approve → implement) ------------------------------

  /**
   * Launch a two-step run: drive the plan + spec phase now (settling to
   * `awaiting_plan_approval`), having pre-resolved BOTH phases' backend/model/
   * permission so {@link approvePlan} stays deterministic if Settings change.
   * The plan phase uses `dto.backendId`/`dto.model` (the composer's pick) or the
   * Settings plan defaults; the implement phase always resolves from Settings.
   */
  private async launchTwoStep(dto: LaunchRunDto, opts: LaunchOptions): Promise<Run> {
    const project = await this.support.requireProject(dto.projectId);
    const settings = await this.support.requireSettings();

    const plan = await this.resolvePhaseConfig({
      backendId: dto.backendId ?? settings.planBackendId ?? settings.defaultBackendId,
      model: dto.model ?? settings.planModel,
      profileName: settings.planPermissionProfile,
    });
    const implement = await this.resolvePhaseConfig({
      backendId: settings.implementBackendId ?? settings.defaultBackendId,
      model: settings.implementModel,
      profileName: settings.implementPermissionProfile,
    });

    const twoStep: TwoStepConfig = { plan: plan.config, implement: implement.config };
    const run = await this.runs.save(
      this.runs.create({
        projectId: project.id,
        backendId: plan.config.backendId,
        status: 'queued',
        trigger: opts.trigger ?? 'manual',
        scheduleId: opts.scheduleId ?? null,
        mode: 'two_step',
        phase: 'plan',
        prompt: dto.prompt,
        model: plan.config.model,
        permissionMode: plan.config.permissionMode,
        twoStep,
      }),
    );

    const specRelPath = this.specRelPath(dto.prompt, run.id);
    void this.admitThenExecute(run, project, plan.backend, plan.policy, {
      promptOverride: this.planPrompt(dto.prompt, specRelPath),
      phase: 'plan',
      specRelPath,
      planGate: true,
    }).catch(async (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Run ${run.id} plan phase failed to execute: ${message}`);
      await this.failRun(run.id, message).catch(() => undefined);
    });

    return run;
  }

  /**
   * Approve a two-step run's plan: advance to the implement phase, swap in the
   * implement backend/model/permission resolved at launch, and re-drive in the
   * SAME worktree. Settles to `awaiting_review` for the final diff gate.
   */
  async approvePlan(id: string): Promise<Run> {
    const run = await this.get(id);
    if (run.mode !== 'two_step' || run.status !== 'awaiting_plan_approval') {
      throw new BadRequestException(
        `Run ${id} is not awaiting plan approval (status: ${run.status})`,
      );
    }
    const iso = run.isolation;
    const twoStep = run.twoStep;
    if (!iso || !twoStep) {
      throw new BadRequestException(`Run ${id} has no plan worktree to continue`);
    }
    const project = await this.support.requireProject(run.projectId);
    const impl = twoStep.implement;
    const backend = await this.support.requireBackend(impl.backendId);
    const profile = impl.permissionProfileId
      ? await this.profiles.findOne({ where: { id: impl.permissionProfileId } })
      : null;
    const policy = await this.resolvePolicy(profile, {});

    // Advance to the implement phase on the same run row + worktree.
    run.phase = 'implement';
    run.backendId = backend.id;
    run.model = impl.model;
    run.permissionMode = impl.permissionMode;
    run.error = null;
    await this.runs.save(run);

    const specRelPath = this.specRelPath(run.prompt, run.id);
    void this.admitThenExecute(run, project, backend, policy, {
      providedWorktree: { path: iso.worktreePath, branch: iso.branch, baseSha: iso.baseSha },
      promptOverride: this.implementPrompt(run.prompt, run.spec, specRelPath),
      phase: 'implement',
    }).catch(async (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(`Run ${run.id} implement phase failed to execute: ${message}`);
      await this.failRun(run.id, message).catch(() => undefined);
    });

    return run;
  }

  /** Reject a two-step run's plan: discard the worktree, mark rejected. */
  async rejectPlan(id: string): Promise<Run> {
    const run = await this.get(id);
    if (run.mode !== 'two_step' || run.status !== 'awaiting_plan_approval') {
      throw new BadRequestException(
        `Run ${id} is not awaiting plan approval (status: ${run.status})`,
      );
    }
    if (run.isolation) {
      await this.review.reviewDiscard({ path: run.isolation.worktreePath });
    }
    run.status = 'rejected';
    run.endedAt = new Date();
    const saved = await this.runs.save(run);
    this.emitStatus(saved);
    return saved;
  }

  /**
   * Resolve one phase's backend/model/permission + enforcement policy. The
   * permission profile is looked up by NAME (Settings stores names); a missing
   * profile leaves permissionMode null (drive applies the safe default).
   */
  private async resolvePhaseConfig(input: {
    backendId: string | null | undefined;
    model: string | null | undefined;
    profileName: string;
  }): Promise<{ backend: AgentBackend; policy: RunPolicy; config: TwoStepPhaseConfig }> {
    const backend = await this.support.resolveBackend(input.backendId);
    const profile = await this.profiles.findOne({ where: { name: input.profileName } });
    const policy = await this.resolvePolicy(profile, {});
    const config: TwoStepPhaseConfig = {
      backendId: backend.id,
      model: input.model ?? backend.defaultModel ?? null,
      permissionProfileId: profile?.id ?? null,
      permissionMode: profile?.permissionMode ?? null,
    };
    return { backend, policy, config };
  }

  /** Worktree-relative path for the plan phase's spec doc. */
  private specRelPath(prompt: string, runId: string): string {
    const slug =
      prompt
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'spec';
    return `docs/specs/${slug}-${runId.slice(-6).toLowerCase()}.md`;
  }

  /** Read the spec the plan phase wrote (falling back to its final message). */
  private async captureSpec(
    worktreePath: string,
    specRelPath: string | undefined,
    finalText: string | undefined,
  ): Promise<string | null> {
    if (specRelPath) {
      const p = join(worktreePath, specRelPath);
      try {
        if (existsSync(p)) {
          return await readFile(p, 'utf8');
        }
      } catch {
        /* fall through to the final message */
      }
    }
    return finalText ?? null;
  }

  /** Wrap the user's prompt as the plan + spec step. */
  private planPrompt(userPrompt: string, specRelPath: string): string {
    return [
      "You are the PLAN step of agents-hub's two-step workflow " +
        '(plan → human approval → implement). Follow the `hub-plan` skill if available.',
      '',
      `Investigate the repository (read-only) and WRITE an implementation spec as Markdown to \`${specRelPath}\` ` +
        '(relative to the repo root; also provided as $AGENTS_HUB_SPEC_PATH). The spec must cover: the goal, a ' +
        'concrete step-by-step plan, the files/areas to change, how it will be tested, and risks. Do NOT implement ' +
        'the change or modify any source file other than creating that spec document — a human approves the spec ' +
        'before the implement step runs. End with a 2–3 sentence summary and the spec path.',
      '',
      'Request:',
      userPrompt,
    ].join('\n');
  }

  /** Wrap the user's prompt + approved spec as the implement + test step. */
  private implementPrompt(userPrompt: string, spec: string | null, specRelPath: string): string {
    return [
      "You are the IMPLEMENT step of agents-hub's two-step workflow. A human has APPROVED the spec below. " +
        'Follow the `hub-implement` skill if available.',
      '',
      'Implement the approved spec in full, and WRITE TESTS together with the change (a change is not done without ' +
        `tests). Keep \`${specRelPath}\` updated if the plan changes materially. Run the project's checks where ` +
        'possible (e.g. `nx affected -t lint test typecheck build`). Then stop for diff review.',
      '',
      'Original request:',
      userPrompt,
      '',
      'Approved spec:',
      spec ?? `(see ${specRelPath} in the worktree)`,
    ].join('\n');
  }

  /**
   * Launch a run from a schedule's inline spec, tagged with trigger 'schedule'
   * and the schedule's id. Builds the launch dto from `schedule.spec` and
   * delegates to the core `launch`.
   */
  launchFromSchedule(schedule: Schedule): Promise<Run> {
    const spec = schedule.spec;
    const dto: LaunchRunDto = {
      projectId: spec.projectId,
      backendId: spec.backendId,
      prompt: spec.prompt,
      model: spec.model,
      permissionMode: spec.permissionMode,
      permissionProfileId: spec.permissionProfileId,
    };
    return this.launch(dto, { trigger: 'schedule', scheduleId: schedule.id });
  }

  /**
   * Active (queued|running) runs spawned by a given schedule. Used by the
   * scheduler to enforce overlap policy.
   */
  findActiveBySchedule(scheduleId: string): Promise<Run[]> {
    return this.runs.find({
      where: { scheduleId, status: In(['queued', 'running']) },
    });
  }

  /**
   * Shared run-creation path used by every entry point (manual launch,
   * schedule, and the workflow engine via {@link runToCompletion}). Resolves
   * the project (404) + backend (404) + optional permission profile
   * (404 → permissionMode), builds the policy, and persists the Run row tagged
   * with the supplied provenance. The run starts `queued`; callers either
   * promote it through the concurrency gate (top-level) or drive it directly
   * (workflow-internal, bypassing the gate).
   */
  private async createRun(spec: RunSpec, provenance: RunProvenance): Promise<PreparedRun> {
    const project = await this.support.requireProject(spec.projectId);
    const backend = await this.support.requireBackend(spec.backendId);

    // Resolve a permission profile when provided; its permissionMode overrides
    // the raw spec.permissionMode and its allow/deny tool lists feed the policy.
    // Otherwise keep the raw value (or null → drive applies the safe default).
    let permissionMode = spec.permissionMode ?? null;
    let profile: PermissionProfile | null = null;
    if (spec.permissionProfileId) {
      profile = await this.profiles.findOne({
        where: { id: spec.permissionProfileId },
      });
      if (!profile) {
        throw new NotFoundException(`Permission profile not found: ${spec.permissionProfileId}`);
      }
      permissionMode = profile.permissionMode;
    }

    const policy = await this.resolvePolicy(profile, {
      maxWallClockSec: spec.maxWallClockSec,
      maxCostUsd: spec.maxCostUsd,
    });

    const run = await this.runs.save(
      this.runs.create({
        projectId: project.id,
        backendId: backend.id,
        status: 'queued',
        trigger: provenance.trigger ?? 'manual',
        scheduleId: provenance.scheduleId ?? null,
        workflowRunId: provenance.workflowRunId ?? null,
        stepKey: provenance.stepKey ?? null,
        prompt: spec.prompt,
        model: spec.model ?? backend.defaultModel ?? null,
        permissionMode,
      }),
    );

    return { run, project, backend, policy };
  }

  /**
   * Top-level launch path: acquire a concurrency slot (parking `queued` until a
   * global + per-backend slot frees), promote the run to `running`, drive it,
   * and release the slot on terminal — whatever the outcome.
   */
  private async admitThenExecute(
    run: Run,
    project: Project,
    backend: AgentBackend,
    policy: RunPolicy,
    extra: Partial<DriveOpts> = {},
  ): Promise<void> {
    await this.concurrency.acquire(backend.id);
    try {
      run.status = 'running';
      // Keep the original start time when re-driving (two-step implement phase).
      run.startedAt = run.startedAt ?? new Date();
      await this.runs.save(run);
      this.emitStatus(run);
      await this.drive(run, project, backend, { finalizeStatus: true, policy, ...extra });
    } finally {
      await this.concurrency.release(backend.id).catch(() => undefined);
    }
  }

  /**
   * Run a spec to completion and RETURN the outcome, for the workflow engine to
   * compose. Creates the Run row (tagged with trigger/workflowRunId/stepKey),
   * drives it through the shared {@link drive} path, and returns
   * `{ run, result, diff }`. When `opts.worktree` is set the run executes IN
   * that worktree (not created/removed here); otherwise a fresh worktree is
   * created (and left in place for review, like the manual path).
   *
   * BYPASSES the concurrency gate by design: workflow-internal runs run
   * immediately so a workflow can't deadlock waiting on slots its own steps
   * would need.
   */
  async runToCompletion(
    spec: RunSpec,
    opts: RunToCompletionOptions = {},
  ): Promise<RunToCompletionResult> {
    const { run, project, backend, policy } = await this.createRun(spec, {
      trigger: opts.trigger ?? 'workflow',
      workflowRunId: opts.workflowRunId ?? null,
      stepKey: opts.stepKey ?? null,
    });

    // Promote directly to running (no gate) and drive.
    run.status = 'running';
    run.startedAt = new Date();
    await this.runs.save(run);

    return this.drive(run, project, backend, {
      providedWorktree: opts.worktree,
      finalizeStatus: opts.finalizeStatus ?? false,
      policy,
    });
  }

  /**
   * Drive the full run: create the worktree, spawn the CLI, persist + relay
   * its events, capture the diff as an artifact, and settle the run status.
   */
  private async drive(
    run: Run,
    project: Project,
    backend: AgentBackend,
    opts: DriveOpts,
  ): Promise<RunToCompletionResult> {
    const settings = await this.support.requireSettings();
    const { policy } = opts;

    // 0) Ensure the run dir exists so the on-disk event log can be appended.
    const logPath = this.logPath(settings.runsRoot, run.id);
    await mkdir(dirname(logPath), { recursive: true });

    // 1) Worktree: reuse a provided one (shared pipelines) or create our own.
    //    A provided worktree is owned by the caller — never removed here. The
    //    manual/scheduled path leaves its own worktree in place for review.
    const worktree = opts.providedWorktree
      ? opts.providedWorktree
      : await this.worktrees.create(project.absPath, run.id, {
          worktreesRoot: settings.worktreesRoot,
          baseBranch: project.defaultBranch ?? undefined,
        });
    // Effective isolation mode: guest Settings default, with a per-run override
    // if one was recorded on the run (none is set today, but this is the hook).
    const isolationMode: IsolationMode =
      (run.isolation?.strategy === 'docker' ? 'docker' : undefined) ?? settings.isolationMode;
    run.isolation = {
      strategy: isolationMode,
      worktreePath: worktree.path,
      branch: worktree.branch,
      baseSha: worktree.baseSha,
    };
    await this.runs.save(run);

    // 1b) Inject the hub's `hub-*` skills into the worktree so the agent can
    //     follow them. Stripped again before the diff is captured (step 4) so
    //     they never land in the user's repo. Best-effort — never blocks a run.
    await this.skills.inject(worktree.path);

    // 2) Build the run request. SAFE permission mode by default. The hub hands
    //    the agent its run context via AGENTS_HUB_* env vars (the spec path is
    //    worktree-relative so it resolves under both worktree and docker cwd).
    const kind = backend.kind as AgentKind;
    const defaultPermission = kind === 'claude' ? 'plan' : 'default';
    const hubEnv: Record<string, string> = {
      AGENTS_HUB_RUN_ID: run.id,
      ...(opts.phase ? { AGENTS_HUB_PHASE: opts.phase } : {}),
      ...(opts.specRelPath ? { AGENTS_HUB_SPEC_PATH: opts.specRelPath } : {}),
    };
    const req: RunRequest = {
      runId: run.id,
      prompt: opts.promptOverride ?? run.prompt,
      cwd: worktree.path,
      model: run.model ?? undefined,
      permissionMode: run.permissionMode ?? defaultPermission,
      binPath: backend.binPath,
      sessionId: backend.capabilities?.sessionInjection ? randomUUID() : undefined,
      env: hubEnv,
      extraArgs: backend.extraArgs?.length ? backend.extraArgs : undefined,
      allowTools: policy.allowTools?.length ? policy.allowTools : undefined,
      denyTools: policy.denyTools?.length ? policy.denyTools : undefined,
    };

    // Track cost/session as usage + result events arrive.
    let costUsd: number | undefined;
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;
    let sessionId: string | undefined = req.sessionId;

    // --- Caps enforcement -------------------------------------------------
    // The first cap breached records its reason here; on the run's close we
    // settle it to 'failed' with this error instead of the agent's result.
    let capBreach: string | undefined;
    // Wall-clock cap: cancel the process group once the budget elapses.
    const wallTimer = setTimeout(() => {
      if (capBreach) return;
      capBreach = `timed_out (${policy.maxWallClockSec}s)`;
      this.logger.warn(`Run ${run.id} ${capBreach} — cancelling`);
      this.processes.cancel(run.id);
    }, policy.maxWallClockSec * 1000);
    // Don't keep the event loop alive purely for this timer.
    if (typeof wallTimer.unref === 'function') wallTimer.unref();

    const onEvent = (event: AgentEvent): void => {
      // a) persist using the parser's own monotonic seq (the single source of
      //    truth). The DB column, the live WS frame, and the web client dedup
      //    are all keyed on this same `event.seq`, so backfill on reconnect
      //    lines up exactly with live frames.
      void this.events
        .save(
          this.events.create({
            runId: run.id,
            seq: event.seq,
            ts: event.ts,
            type: event.kind,
            payload: event,
          }),
        )
        .catch((err: unknown) => {
          const m = err instanceof Error ? err.message : String(err);
          this.logger.warn(`Failed to persist event for run ${run.id}: ${m}`);
        });

      // a2) durable on-disk copy: one JSON line per event (non-blocking).
      void appendFile(logPath, `${JSON.stringify(event)}\n`, 'utf8').catch((err: unknown) => {
        const m = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Failed to append event log for run ${run.id}: ${m}`);
      });

      // b) capture cost/usage + session id
      if (event.kind === 'usage') {
        if (event.costUsd != null) costUsd = event.costUsd;
        if (event.inputTokens != null) inputTokens = event.inputTokens;
        if (event.outputTokens != null) outputTokens = event.outputTokens;
      }
      if (event.kind === 'run_started' && event.sessionId) sessionId = event.sessionId;
      if (event.kind === 'run_result') {
        if (event.costUsd != null) costUsd = event.costUsd;
        if (event.sessionId) sessionId = event.sessionId;
      }

      // b2) cost cap: cancel as soon as cumulative cost exceeds the budget.
      if (!capBreach && costUsd != null && costUsd > policy.maxCostUsd) {
        capBreach = `cost_exceeded ($${policy.maxCostUsd})`;
        this.logger.warn(`Run ${run.id} ${capBreach} — cancelling`);
        this.processes.cancel(run.id);
      }

      // c) relay live to the WS gateway
      this.bus.emit(RUN_EVENT, {
        runId: run.id,
        event,
      } satisfies RunEventBusMessage);
    };

    const adapter = this.registry.getAdapter(kind);

    // Docker isolation: wrap the CLI spawn in `docker run`. The agent CLI needs
    // network to reach its model API, so the container is online; the worktree
    // is mounted read-write and the per-backend auth dir read-only. The default
    // 'worktree' mode passes no transform (host spawn, unchanged).
    const transformSpec =
      isolationMode === 'docker' ? this.buildDockerTransform(kind, worktree.path) : undefined;

    const { result } = await this.processes.start(adapter, req, onEvent, {
      transformSpec,
    });

    // Run reached a terminal state — stop the wall-clock cap timer.
    clearTimeout(wallTimer);

    // 3) Capture final accounting.
    run.endedAt = new Date();
    run.sessionId = sessionId ?? null;
    if (result.finalText) run.summary = result.finalText;
    if (costUsd != null || inputTokens != null || outputTokens != null) {
      run.cost = { usd: costUsd, inputTokens, outputTokens };
    }

    // 3b) Strip the injected hub skills BEFORE diffing so they never appear in
    //     the run's changes or get committed on approve. Best-effort.
    await this.skills.cleanup(worktree.path);

    // 4) Diff the worktree against its base SHA and persist the patch.
    let filesChanged = 0;
    let capturedDiff: (WorktreeDiff & { branch: string; baseSha: string }) | undefined;
    try {
      const diff = await this.worktrees.diff(worktree.path, worktree.baseSha);
      filesChanged = diff.filesChanged;
      capturedDiff = { ...diff, branch: worktree.branch, baseSha: worktree.baseSha };
      const patchPath = `${settings.runsRoot}/${run.id}/diff.patch`;
      await mkdir(dirname(patchPath), { recursive: true });
      await writeFile(patchPath, diff.patch, 'utf8');
      await this.artifacts.save(
        this.artifacts.create({
          runId: run.id,
          kind: 'diff',
          path: patchPath,
          meta: {
            filesChanged: diff.filesChanged,
            insertions: diff.insertions,
            deletions: diff.deletions,
            branch: worktree.branch,
            baseSha: worktree.baseSha,
          },
        }),
      );
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Failed to capture diff for run ${run.id}: ${m}`);
    }

    // 4b) Register the on-disk event log as a 'log' artifact (idempotent).
    if (existsSync(logPath)) {
      try {
        const existing = await this.artifacts.findOne({
          where: { runId: run.id, kind: 'log' },
        });
        if (!existing) {
          await this.artifacts.save(
            this.artifacts.create({ runId: run.id, kind: 'log', path: logPath, meta: {} }),
          );
        }
      } catch (err) {
        const m = err instanceof Error ? err.message : String(err);
        this.logger.warn(`Failed to register log artifact for run ${run.id}: ${m}`);
      }
    }

    // 5) Settle status.
    //  - cap breach: always 'failed' with the breach reason, regardless of
    //    what the (cancelled) agent process reported.
    //  - finalizeStatus (manual/scheduled): awaiting_review when there are
    //    changes, else succeeded; failed on agent error.
    //  - else (engine-managed step): just mark succeeded/failed on the agent
    //    result and let the workflow engine drive review/merge decisions.
    if (capBreach) {
      run.status = 'failed';
      run.error = capBreach;
    } else if (result.status !== 'success') {
      run.status = 'failed';
      run.error = result.finalText ?? 'agent run failed';
    } else if (opts.planGate) {
      // Plan phase done: capture the spec and pause for human approval. The
      // worktree is left in place so the implement phase can continue in it.
      run.spec = await this.captureSpec(worktree.path, opts.specRelPath, result.finalText);
      run.status = 'awaiting_plan_approval';
    } else if (opts.finalizeStatus && filesChanged > 0) {
      run.status = 'awaiting_review';
    } else {
      run.status = 'succeeded';
    }
    await this.runs.save(run);
    this.emitStatus(run);

    // 6) Review media: when a run is ready for review and its project has a
    //    preview recipe, record a demo of the app in the background. This must
    //    never block or fail the run — the worktree is left in place for review,
    //    so the recorder can boot the app from it after we return.
    if (run.status === 'awaiting_review' && project.preview?.cmd && project.preview?.url) {
      void this.recordReviewMedia(run.id, project.preview, worktree.path, settings.runsRoot);
    }

    return { run, result, diff: capturedDiff };
  }

  /**
   * Record a review demo of the run's app and persist the produced files as
   * `video`/`screenshot` artifacts. Best-effort: any failure is logged and
   * swallowed so it can never affect the run's outcome. Re-emits the run status
   * on success so an open review card can pick the media up.
   */
  private async recordReviewMedia(
    runId: string,
    preview: ProjectPreview,
    worktreePath: string,
    runsRoot: string,
  ): Promise<void> {
    try {
      const outDir = join(runsRoot, runId, 'media');
      const media = await this.recording.recordRun({
        worktreePath,
        preview,
        outDir,
        name: 'review',
      });
      const files = [...media.videos, ...media.screenshots];
      if (files.length === 0) {
        this.logger.warn(`Review recording for run ${runId} produced no media`);
        return;
      }
      await this.artifacts.save(
        files.map((f) =>
          this.artifacts.create({
            runId,
            kind: f.kind,
            path: f.path,
            meta: { filename: f.file, bytes: f.bytes, ...f.meta },
          }),
        ),
      );
      this.logger.log(`Recorded ${files.length} review artifact(s) for run ${runId}`);
      // Nudge listeners that the run changed (media is now available).
      const fresh = await this.runs.findOne({ where: { id: runId } });
      if (fresh) {
        this.emitStatus(fresh);
      }
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Review recording failed for run ${runId}: ${m}`);
    }
  }

  /**
   * Evaluate the merge gate for a reviewed run WITHOUT merging (dry-run).
   * Delegates to {@link MergeGateService}; kept here so the controller's
   * `GET /runs/:id/gate` call site is unchanged.
   */
  evaluateGate(id: string): Promise<GateResult> {
    return this.mergeGate.evaluateGate(id);
  }

  /** Cancel a live run. */
  async cancel(id: string): Promise<Run> {
    const run = await this.get(id);
    this.processes.cancel(id);
    run.status = 'cancelled';
    run.endedAt = new Date();
    const saved = await this.runs.save(run);
    this.emitStatus(saved);
    return saved;
  }

  /**
   * Approve a reviewed run: evaluate the merge gate (unless `force`), then
   * commit, merge into the project, and tear down. When the gate fails and
   * `force` is not set, throws a 422 carrying `{ message, reasons, testOutput }`
   * and does NOT merge.
   */
  async approve(id: string, force = false): Promise<Run> {
    const run = await this.get(id);
    if (run.status !== 'awaiting_review') {
      throw new BadRequestException(`Run ${id} is not awaiting review (status: ${run.status})`);
    }
    const iso = run.isolation;
    if (!iso) {
      throw new BadRequestException(`Run ${id} has no isolation worktree to merge`);
    }

    // Gate check first (unless forced). On failure, 422 + reasons, no merge.
    if (!force) {
      const gate = await this.mergeGate.evaluateGate(id);
      if (!gate.passed) {
        throw new HttpException(
          {
            message: 'Merge gate failed',
            reasons: gate.reasons,
            ...(gate.testOutput != null ? { testOutput: gate.testOutput } : {}),
          },
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
    }

    const project = await this.support.requireProject(run.projectId);

    const { commit } = await this.review.reviewMerge(
      { path: iso.worktreePath, branch: iso.branch, baseSha: iso.baseSha },
      project.absPath,
      'merge',
      `agents-hub run ${id}`,
    );
    await this.artifacts.save(
      this.artifacts.create({ runId: id, kind: 'commit', path: null, meta: { commit } }),
    );

    run.status = 'succeeded';
    const saved = await this.runs.save(run);
    this.emitStatus(saved);
    return saved;
  }

  /** Reject a reviewed run: discard the worktree, mark rejected. */
  async reject(id: string): Promise<Run> {
    const run = await this.get(id);
    if (run.isolation) {
      await this.review.reviewDiscard({ path: run.isolation.worktreePath });
    }
    run.status = 'rejected';
    const saved = await this.runs.save(run);
    this.emitStatus(saved);
    return saved;
  }

  // --- internals ----------------------------------------------------------

  /**
   * Resolve the enforcement policy for a run: tool allow/deny lists from the
   * permission profile (if any) and the wall-clock/cost caps — the per-run
   * override when supplied, otherwise the guest Settings default.
   */
  private async resolvePolicy(
    profile: PermissionProfile | null,
    overrides: { maxWallClockSec?: number; maxCostUsd?: number },
  ): Promise<RunPolicy> {
    const settings = await this.support.requireSettings();
    return {
      allowTools: profile?.allowTools?.length ? profile.allowTools : undefined,
      denyTools: profile?.denyTools?.length ? profile.denyTools : undefined,
      maxWallClockSec: overrides.maxWallClockSec ?? settings.maxWallClockSec,
      maxCostUsd: overrides.maxCostUsd ?? settings.maxCostUsd,
    };
  }

  /** On-disk JSONL event log path for a run: `${runsRoot}/${runId}/events.jsonl`. */
  private logPath(runsRoot: string, runId: string): string {
    return join(runsRoot, runId, 'events.jsonl');
  }

  /**
   * Build a {@link ProcessManager} spawn transform that wraps the agent CLI in
   * `docker run` for `isolationMode='docker'`. Mounts the worktree read-write,
   * the per-backend CLI auth dir read-only, and keeps the network online so the
   * CLI can reach its model API. The constructed `docker run` argv is logged so
   * the wiring is verifiable without a live container.
   */
  private buildDockerTransform(
    kind: AgentKind,
    worktreePath: string,
  ): (spec: SpawnSpec) => SpawnSpec {
    // Docker bind-mount syntax is colon-delimited; a ':' in a host path would
    // corrupt the mount spec. Reject it rather than silently mis-mount.
    if (worktreePath.includes(':')) {
      throw new BadRequestException(
        `Cannot run in docker: worktree path contains ':' (${worktreePath})`,
      );
    }

    const info = DOCKER_CLI_INFO[kind];
    const home = homedir();
    // First existing per-backend auth dir, mounted read-only (optional).
    const cliAuthDir = info.authDirs.map((rel) => join(home, rel)).find((dir) => existsSync(dir));
    if (cliAuthDir && cliAuthDir.includes(':')) {
      throw new BadRequestException(
        `Cannot run in docker: CLI auth dir contains ':' (${cliAuthDir})`,
      );
    }

    return (spec: SpawnSpec): SpawnSpec => {
      const docker = toDockerSpawn(spec, {
        image: this.dockerAgentImage,
        worktreePath,
        cliAuthDir,
        // Agent CLIs must reach their model API; keep the container online.
        allowNetwork: true,
        home,
        innerCmd: info.innerCmd,
      });
      this.logger.log(`[docker isolation] ${kind} run argv: docker ${docker.args.join(' ')}`);
      return docker;
    };
  }

  private async failRun(id: string, message: string): Promise<void> {
    const run = await this.runs.findOne({ where: { id } });
    if (!run) return;
    run.status = 'failed';
    run.error = message;
    run.endedAt = new Date();
    const saved = await this.runs.save(run);
    this.emitStatus(saved);
  }

  private emitStatus(run: Run): void {
    this.bus.emit(RUN_STATUS, {
      runId: run.id,
      status: run.status,
      run,
    } satisfies RunStatusBusMessage<Run>);
  }
}
