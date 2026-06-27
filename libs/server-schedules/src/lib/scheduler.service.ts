import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CronJob, validateCronExpression } from 'cron';
import { Run, Schedule } from '@agents-hub/server-database';
import { RunService } from '@agents-hub/server-runs';
import { CreateScheduleDto } from './create-schedule.dto';
import { UpdateScheduleDto } from './update-schedule.dto';

/**
 * Minimum allowed gap between two consecutive fires. Blocks sub-minute crons
 * (e.g. the 6-field `* * * * * *`, which fires every second) that would spawn
 * agent runs unboundedly — a local resource/cost fork-bomb.
 */
const MIN_INTERVAL_MS = 60_000;

/**
 * Owns the lifecycle of cron-style recurring runs: persistence (CRUD) plus the
 * live `@nestjs/schedule` registry. On bootstrap it loads every enabled
 * Schedule row and registers a CronJob; CRUD mutations keep the registry in
 * sync via register/unregister/reschedule. Job keys are deterministic
 * (`schedule:<id>`) so we can find/replace a single schedule's job.
 */
@Injectable()
export class SchedulerService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SchedulerService.name);

  constructor(
    @InjectRepository(Schedule) private readonly schedules: Repository<Schedule>,
    private readonly registry: SchedulerRegistry,
    private readonly runs: RunService,
  ) {}

  // --- bootstrap ----------------------------------------------------------

  async onApplicationBootstrap(): Promise<void> {
    const enabled = await this.schedules.find({ where: { enabled: true } });
    for (const schedule of enabled) {
      try {
        this.register(schedule);
      } catch (err) {
        const m = err instanceof Error ? err.message : String(err);
        this.logger.error(`Failed to register schedule ${schedule.id}: ${m}`);
      }
    }
    this.logger.log(`Registered ${enabled.length} enabled schedule(s).`);
  }

  // --- registry sync ------------------------------------------------------

  /** Deterministic registry key for a schedule's CronJob. */
  private jobKey(id: string): string {
    return `schedule:${id}`;
  }

  /** Whether a CronJob is currently registered for this schedule. */
  private hasJob(id: string): boolean {
    try {
      this.registry.getCronJob(this.jobKey(id));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Register (or replace) the CronJob for a schedule and persist its computed
   * nextRunAt. Idempotent: if a job for this id already exists it is removed
   * first, guarding against duplicate-key errors.
   */
  register(schedule: Schedule): void {
    const key = this.jobKey(schedule.id);
    this.unregister(schedule.id);

    const job = CronJob.from({
      cronTime: schedule.cron,
      timeZone: schedule.timezone || 'UTC',
      start: true,
      onTick: () => {
        void this.fire(schedule.id);
      },
    });
    this.registry.addCronJob(key, job as never);

    // Persist the next fire time (best-effort, fire-and-forget).
    const next = this.computeNextRunAt(schedule.cron, schedule.timezone);
    void this.schedules.update({ id: schedule.id }, { nextRunAt: next }).catch(() => undefined);
  }

  /** Remove a schedule's CronJob from the registry if present. */
  unregister(id: string): void {
    if (this.hasJob(id)) {
      this.registry.deleteCronJob(this.jobKey(id));
    }
  }

  /** Re-register a schedule when enabled; otherwise unregister it. */
  reschedule(schedule: Schedule): void {
    if (schedule.enabled) {
      this.register(schedule);
    } else {
      this.unregister(schedule.id);
      void this.schedules.update({ id: schedule.id }, { nextRunAt: null }).catch(() => undefined);
    }
  }

  // --- firing -------------------------------------------------------------

  /**
   * Fire a schedule: enforce overlap policy, launch a run (when allowed), and
   * update lastRunAt/lastRunId/nextRunAt. Used by both the cron tick and the
   * run-now path. `force` (run-now) ignores the `enabled` flag.
   */
  async fire(id: string, force = false): Promise<string | null> {
    const schedule = await this.schedules.findOne({ where: { id } });
    if (!schedule) {
      this.logger.warn(`Schedule ${id} fired but no longer exists; unregistering.`);
      this.unregister(id);
      return null;
    }
    if (!schedule.enabled && !force) {
      this.logger.warn(`Schedule ${id} fired while disabled; unregistering.`);
      this.unregister(id);
      return null;
    }

    const next = schedule.enabled ? this.computeNextRunAt(schedule.cron, schedule.timezone) : null;
    const now = new Date();

    // Overlap policy: inspect active runs this schedule spawned.
    const active = await this.runs.findActiveBySchedule(id);
    if (active.length > 0) {
      if (schedule.overlapPolicy === 'skip') {
        this.logger.log(
          `Schedule ${id} skipped: ${active.length} active run(s) (overlapPolicy=skip).`,
        );
        await this.schedules.update({ id }, { nextRunAt: next });
        return null;
      }
      if (schedule.overlapPolicy === 'cancel-previous') {
        this.logger.log(
          `Schedule ${id} cancelling ${active.length} active run(s) (overlapPolicy=cancel-previous).`,
        );
        for (const run of active) {
          await this.runs.cancel(run.id).catch((err: unknown) => {
            const m = err instanceof Error ? err.message : String(err);
            this.logger.warn(`Failed to cancel run ${run.id}: ${m}`);
          });
        }
      }
      // 'queue' → fall through and launch regardless.
    }

    const run = await this.runs.launchFromSchedule(schedule);
    await this.schedules.update({ id }, { lastRunAt: now, lastRunId: run.id, nextRunAt: next });
    this.logger.log(`Schedule ${id} launched run ${run.id} (trigger=schedule).`);
    return run.id;
  }

  // --- CRUD ---------------------------------------------------------------

  /** All schedules, newest first, each with a freshly computed nextRunAt. */
  async list(): Promise<Schedule[]> {
    const rows = await this.schedules.find({ order: { createdAt: 'DESC' } });
    return rows.map((s) => this.withNextRunAt(s));
  }

  /** A single schedule (404 if missing), with a freshly computed nextRunAt. */
  async get(id: string): Promise<Schedule> {
    const schedule = await this.schedules.findOne({ where: { id } });
    if (!schedule) {
      throw new NotFoundException(`Schedule not found: ${id}`);
    }
    return this.withNextRunAt(schedule);
  }

  /** Create a schedule, register it (if enabled), and return it. */
  async create(dto: CreateScheduleDto): Promise<Schedule> {
    this.assertValidCron(dto.cron);
    const schedule = await this.schedules.save(
      this.schedules.create({
        name: dto.name,
        cron: dto.cron,
        timezone: dto.timezone ?? 'UTC',
        enabled: dto.enabled ?? true,
        overlapPolicy: dto.overlapPolicy ?? 'skip',
        spec: dto.spec,
      }),
    );
    if (schedule.enabled) {
      this.register(schedule);
    }
    return this.withNextRunAt(schedule);
  }

  /** Update a schedule's fields and re-sync the registry. */
  async update(id: string, dto: UpdateScheduleDto): Promise<Schedule> {
    const schedule = await this.schedules.findOne({ where: { id } });
    if (!schedule) {
      throw new NotFoundException(`Schedule not found: ${id}`);
    }
    if (dto.cron !== undefined) this.assertValidCron(dto.cron);

    if (dto.name !== undefined) schedule.name = dto.name;
    if (dto.cron !== undefined) schedule.cron = dto.cron;
    if (dto.timezone !== undefined) schedule.timezone = dto.timezone;
    if (dto.enabled !== undefined) schedule.enabled = dto.enabled;
    if (dto.overlapPolicy !== undefined) schedule.overlapPolicy = dto.overlapPolicy;
    if (dto.spec !== undefined) schedule.spec = dto.spec;

    const saved = await this.schedules.save(schedule);
    this.reschedule(saved);
    return this.withNextRunAt(saved);
  }

  /** Unregister + delete a schedule. */
  async remove(id: string): Promise<void> {
    const schedule = await this.schedules.findOne({ where: { id } });
    if (!schedule) {
      throw new NotFoundException(`Schedule not found: ${id}`);
    }
    this.unregister(id);
    await this.schedules.delete({ id });
  }

  /**
   * Trigger a schedule immediately, bypassing cron but respecting overlap
   * policy. Returns the launched run, or null when skipped by overlap policy.
   */
  async runNow(id: string): Promise<Run | null> {
    const schedule = await this.schedules.findOne({ where: { id } });
    if (!schedule) {
      throw new NotFoundException(`Schedule not found: ${id}`);
    }
    const runId = await this.fire(id, true);
    return runId ? this.runs.get(runId) : null;
  }

  // --- helpers ------------------------------------------------------------

  /** Throw BadRequest on an invalid or too-frequent cron expression. */
  private assertValidCron(cron: string): void {
    const result = validateCronExpression(cron);
    if (!result.valid) {
      const reason = result.error?.message ?? 'invalid cron expression';
      throw new BadRequestException(`Invalid cron expression "${cron}": ${reason}`);
    }
    this.assertMinInterval(cron);
  }

  /** Reject schedules that fire more often than {@link MIN_INTERVAL_MS}. */
  private assertMinInterval(cron: string): void {
    let gapMs: number | null = null;
    try {
      const job = CronJob.from({
        cronTime: cron,
        timeZone: 'UTC',
        start: false,
        onTick: () => undefined,
      });
      const [first, second] = job.nextDates(2);
      if (first && second) {
        gapMs = second.toMillis() - first.toMillis();
      }
    } catch {
      // Syntax was already accepted by validateCronExpression; if we can't
      // compute an interval here, don't block on it.
      return;
    }
    if (gapMs !== null && gapMs < MIN_INTERVAL_MS) {
      throw new BadRequestException(
        `Cron "${cron}" fires too frequently (every ${Math.round(gapMs / 1000)}s); ` +
          `the minimum interval is ${MIN_INTERVAL_MS / 1000}s.`,
      );
    }
  }

  /** Compute the next fire time for a cron+timezone, or null if invalid. */
  private computeNextRunAt(cron: string, timezone: string): Date | null {
    try {
      const job = CronJob.from({
        cronTime: cron,
        timeZone: timezone || 'UTC',
        start: false,
        onTick: () => undefined,
      });
      return job.nextDate().toJSDate();
    } catch {
      return null;
    }
  }

  /** Return a copy of a schedule with its nextRunAt recomputed for responses. */
  private withNextRunAt(schedule: Schedule): Schedule {
    schedule.nextRunAt = schedule.enabled
      ? this.computeNextRunAt(schedule.cron, schedule.timezone)
      : null;
    return schedule;
  }
}
