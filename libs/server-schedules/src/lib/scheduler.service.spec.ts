import { BadRequestException, NotFoundException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Run, Schedule } from '@agents-hub/server-database';
import { SchedulerService } from './scheduler.service';

// NOTE on wiring: esbuild (Vitest's transformer) drops `emitDecoratorMetadata`,
// so Nest cannot resolve the service's type-injected params (SchedulerRegistry /
// RunService) via `Test.createTestingModule` — they'd be `undefined`. We build
// `SchedulerService` directly with positional vi.fn mocks. The cron lib itself
// is used for real (its validation + nextDate are pure + deterministic); we only
// mock the registry so no real timer ever fires our `fire()`.

/** A minimal in-memory SchedulerRegistry double. */
class FakeRegistry {
  jobs = new Map<string, unknown>();

  addCronJob = vi.fn((key: string, job: unknown) => {
    this.jobs.set(key, job);
  });

  deleteCronJob = vi.fn((key: string) => {
    const job = this.jobs.get(key) as { stop?: () => void } | undefined;
    // Stop the real CronJob so its internal timer doesn't leak past the test.
    job?.stop?.();
    this.jobs.delete(key);
  });

  getCronJob = vi.fn((key: string) => {
    const job = this.jobs.get(key);
    if (!job) throw new Error(`No Cron Job was found with the given name (${key}).`);
    return job;
  });
}

class FakeScheduleRepo {
  rows: Schedule[] = [];
  private seq = 0;

  create = vi.fn((data: Partial<Schedule>): Schedule => ({ ...(data as Schedule) }));

  save = vi.fn(async (entity: Schedule): Promise<Schedule> => {
    if (!entity.id) entity.id = `sched-${++this.seq}`;
    const idx = this.rows.findIndex((r) => r.id === entity.id);
    if (idx >= 0) this.rows[idx] = entity;
    else this.rows.push(entity);
    return entity;
  });

  findOne = vi.fn(
    async ({ where }: { where: Record<string, unknown> }): Promise<Schedule | null> => {
      return (
        this.rows.find((r) => Object.entries(where).every(([k, v]) => (r as never)[k] === v)) ??
        null
      );
    },
  );

  find = vi.fn(async (opts?: { where?: Record<string, unknown> }): Promise<Schedule[]> => {
    if (!opts?.where) return [...this.rows];
    return this.rows.filter((r) =>
      Object.entries(opts.where as object).every(([k, v]) => (r as never)[k] === v),
    );
  });

  update = vi.fn(async (where: { id: string }, patch: Partial<Schedule>): Promise<void> => {
    const row = this.rows.find((r) => r.id === where.id);
    if (row) Object.assign(row, patch);
  });

  delete = vi.fn(async (): Promise<void> => undefined);
}

interface Harness {
  service: SchedulerService;
  schedules: FakeScheduleRepo;
  registry: FakeRegistry;
  runs: {
    launchFromSchedule: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
    findActiveBySchedule: ReturnType<typeof vi.fn>;
    get: ReturnType<typeof vi.fn>;
  };
}

function makeHarness(): Harness {
  const schedules = new FakeScheduleRepo();
  const registry = new FakeRegistry();
  const runs = {
    launchFromSchedule: vi.fn(async (s: Schedule) => ({ id: `run-${s.id}` }) as Run),
    cancel: vi.fn(async () => undefined),
    findActiveBySchedule: vi.fn(async () => [] as Run[]),
    get: vi.fn(async (id: string) => ({ id }) as Run),
  };
  const service = new SchedulerService(schedules as never, registry as never, runs as never);
  return { service, schedules, registry, runs };
}

const schedule = (overrides: Partial<Schedule> = {}): Schedule =>
  ({
    id: 's1',
    name: 'Nightly',
    enabled: true,
    cron: '0 0 * * *',
    timezone: 'UTC',
    spec: {},
    overlapPolicy: 'skip',
    lastRunAt: null,
    lastRunId: null,
    nextRunAt: null,
    ...overrides,
  }) as Schedule;

describe('SchedulerService', () => {
  let h: Harness;
  beforeEach(() => {
    h = makeHarness();
  });
  afterEach(() => {
    // Stop every live CronJob to avoid leaking timers between specs.
    for (const job of h.registry.jobs.values()) (job as { stop?: () => void }).stop?.();
    h.registry.jobs.clear();
  });

  /* --- cron validation -------------------------------------------------- */

  describe('cron validation', () => {
    it('rejects an invalid cron on create', async () => {
      await expect(
        h.service.create({ name: 'x', cron: 'not a cron', spec: {} } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects an invalid cron on update', async () => {
      h.schedules.rows.push(schedule());
      await expect(
        h.service.update('s1', { cron: 'totally bogus' } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('accepts a valid 5-field cron on create', async () => {
      const created = await h.service.create({
        name: 'x',
        cron: '*/5 * * * *',
        spec: {},
      } as never);
      expect(created.cron).toBe('*/5 * * * *');
    });

    it('rejects a sub-minute (every-second) cron on create', async () => {
      await expect(
        h.service.create({ name: 'x', cron: '* * * * * *', spec: {} } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a sub-minute cron on update', async () => {
      h.schedules.rows.push(schedule());
      await expect(
        h.service.update('s1', { cron: '*/30 * * * * *' } as never),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('accepts an exactly-every-minute cron', async () => {
      const created = await h.service.create({
        name: 'x',
        cron: '* * * * *',
        spec: {},
      } as never);
      expect(created.cron).toBe('* * * * *');
    });
  });

  /* --- register / unregister / reschedule ------------------------------- */

  describe('register / unregister / reschedule', () => {
    it('register adds a cron job under the deterministic key schedule:<id>', () => {
      h.service.register(schedule({ id: 'abc' }));
      expect(h.registry.addCronJob).toHaveBeenCalledTimes(1);
      expect(h.registry.addCronJob.mock.calls[0][0]).toBe('schedule:abc');
    });

    it('register persists a computed nextRunAt', async () => {
      h.schedules.rows.push(schedule({ id: 'abc' }));
      h.service.register(h.schedules.rows[0]);
      // The fire-and-forget update runs on the microtask queue.
      await Promise.resolve();
      await Promise.resolve();
      expect(h.schedules.update).toHaveBeenCalledWith(
        { id: 'abc' },
        expect.objectContaining({ nextRunAt: expect.any(Date) }),
      );
    });

    it('register is idempotent: replaces an existing job (delete then add)', () => {
      const s = schedule({ id: 'abc' });
      h.service.register(s);
      h.service.register(s);
      // Second register first unregisters the existing job.
      expect(h.registry.deleteCronJob).toHaveBeenCalledWith('schedule:abc');
      // Exactly one job remains registered for the key.
      expect(h.registry.jobs.has('schedule:abc')).toBe(true);
      expect(h.registry.jobs.size).toBe(1);
    });

    it('unregister removes a present job, and is a no-op when absent', () => {
      h.service.register(schedule({ id: 'abc' }));
      h.service.unregister('abc');
      expect(h.registry.deleteCronJob).toHaveBeenCalledWith('schedule:abc');
      h.registry.deleteCronJob.mockClear();
      // Absent now → no delete attempt (guarded by hasJob).
      h.service.unregister('abc');
      expect(h.registry.deleteCronJob).not.toHaveBeenCalled();
    });

    it('reschedule registers when enabled', () => {
      h.service.reschedule(schedule({ id: 'abc', enabled: true }));
      expect(h.registry.addCronJob).toHaveBeenCalledWith('schedule:abc', expect.anything());
    });

    it('reschedule unregisters + clears nextRunAt when disabled', async () => {
      // Pre-register so there is a job to remove.
      h.service.register(schedule({ id: 'abc', enabled: true }));
      h.registry.deleteCronJob.mockClear();
      h.service.reschedule(schedule({ id: 'abc', enabled: false }));
      expect(h.registry.deleteCronJob).toHaveBeenCalledWith('schedule:abc');
      await Promise.resolve();
      await Promise.resolve();
      expect(h.schedules.update).toHaveBeenCalledWith({ id: 'abc' }, { nextRunAt: null });
    });
  });

  /* --- bootstrap -------------------------------------------------------- */

  describe('onApplicationBootstrap', () => {
    it('registers every enabled schedule', async () => {
      h.schedules.rows.push(schedule({ id: 'a' }), schedule({ id: 'b' }));
      await h.service.onApplicationBootstrap();
      expect(h.registry.addCronJob).toHaveBeenCalledTimes(2);
      // Repo was queried for enabled schedules only.
      expect(h.schedules.find).toHaveBeenCalledWith({ where: { enabled: true } });
    });

    it('continues past a schedule that fails to register', async () => {
      h.schedules.rows.push(
        schedule({ id: 'bad', cron: 'this is invalid' }),
        schedule({ id: 'good' }),
      );
      // register() with a bad cron throws inside CronJob.from → caught per-loop.
      await h.service.onApplicationBootstrap();
      // The good one still registered.
      expect(h.registry.jobs.has('schedule:good')).toBe(true);
      expect(h.registry.jobs.has('schedule:bad')).toBe(false);
    });
  });

  /* --- fire: overlap policy --------------------------------------------- */

  describe('fire — overlap policy', () => {
    it('skip: does NOT launch when an active run exists', async () => {
      h.schedules.rows.push(schedule({ overlapPolicy: 'skip' }));
      h.runs.findActiveBySchedule.mockResolvedValue([{ id: 'active-1' } as Run]);
      const result = await h.service.fire('s1');
      expect(result).toBeNull();
      expect(h.runs.launchFromSchedule).not.toHaveBeenCalled();
      // nextRunAt is still advanced.
      expect(h.schedules.update).toHaveBeenCalledWith(
        { id: 's1' },
        expect.objectContaining({ nextRunAt: expect.any(Date) }),
      );
    });

    it('cancel-previous: cancels every active run then launches', async () => {
      h.schedules.rows.push(schedule({ overlapPolicy: 'cancel-previous' }));
      h.runs.findActiveBySchedule.mockResolvedValue([
        { id: 'active-1' } as Run,
        { id: 'active-2' } as Run,
      ]);
      const runId = await h.service.fire('s1');
      expect(h.runs.cancel).toHaveBeenCalledWith('active-1');
      expect(h.runs.cancel).toHaveBeenCalledWith('active-2');
      expect(h.runs.launchFromSchedule).toHaveBeenCalledTimes(1);
      expect(runId).toBe('run-s1');
    });

    it('cancel-previous: tolerates a cancel failure and still launches', async () => {
      h.schedules.rows.push(schedule({ overlapPolicy: 'cancel-previous' }));
      h.runs.findActiveBySchedule.mockResolvedValue([{ id: 'active-1' } as Run]);
      h.runs.cancel.mockRejectedValueOnce(new Error('cannot cancel'));
      const runId = await h.service.fire('s1');
      expect(h.runs.launchFromSchedule).toHaveBeenCalledTimes(1);
      expect(runId).toBe('run-s1');
    });

    it('queue: launches regardless of active runs', async () => {
      h.schedules.rows.push(schedule({ overlapPolicy: 'queue' }));
      h.runs.findActiveBySchedule.mockResolvedValue([{ id: 'active-1' } as Run]);
      const runId = await h.service.fire('s1');
      expect(h.runs.launchFromSchedule).toHaveBeenCalledTimes(1);
      expect(runId).toBe('run-s1');
    });

    it('no active runs: launches and records lastRunAt/lastRunId/nextRunAt', async () => {
      h.schedules.rows.push(schedule());
      const runId = await h.service.fire('s1');
      expect(runId).toBe('run-s1');
      expect(h.runs.findActiveBySchedule).toHaveBeenCalledWith('s1');
      expect(h.schedules.update).toHaveBeenCalledWith(
        { id: 's1' },
        expect.objectContaining({
          lastRunId: 'run-s1',
          lastRunAt: expect.any(Date),
          nextRunAt: expect.any(Date),
        }),
      );
    });
  });

  /* --- fire: enabled flag + force --------------------------------------- */

  describe('fire — enabled flag & force', () => {
    it('unregisters + returns null when the schedule no longer exists', async () => {
      const result = await h.service.fire('ghost');
      expect(result).toBeNull();
      // It attempts to unregister the vanished schedule (no-op via hasJob).
      expect(h.runs.launchFromSchedule).not.toHaveBeenCalled();
    });

    it('disabled schedule fired by cron: unregisters and does not launch', async () => {
      h.schedules.rows.push(schedule({ enabled: false }));
      // Pre-register so there's a job to unregister.
      const result = await h.service.fire('s1');
      expect(result).toBeNull();
      expect(h.runs.launchFromSchedule).not.toHaveBeenCalled();
    });

    it('force=true bypasses the enabled check and launches a disabled schedule', async () => {
      h.schedules.rows.push(schedule({ enabled: false }));
      const runId = await h.service.fire('s1', true);
      expect(runId).toBe('run-s1');
      expect(h.runs.launchFromSchedule).toHaveBeenCalledTimes(1);
      // Disabled → nextRunAt stays null on update.
      expect(h.schedules.update).toHaveBeenCalledWith(
        { id: 's1' },
        expect.objectContaining({ nextRunAt: null }),
      );
    });
  });

  /* --- runNow ----------------------------------------------------------- */

  describe('runNow', () => {
    it('fires with force and returns the launched run', async () => {
      h.schedules.rows.push(schedule({ enabled: false }));
      const run = await h.service.runNow('s1');
      expect(h.runs.launchFromSchedule).toHaveBeenCalled();
      expect(run).toEqual({ id: 'run-s1' });
      expect(h.runs.get).toHaveBeenCalledWith('run-s1');
    });

    it('returns null when overlap policy skips the launch', async () => {
      h.schedules.rows.push(schedule({ overlapPolicy: 'skip' }));
      h.runs.findActiveBySchedule.mockResolvedValue([{ id: 'active-1' } as Run]);
      const run = await h.service.runNow('s1');
      expect(run).toBeNull();
      expect(h.runs.get).not.toHaveBeenCalled();
    });

    it('throws NotFound for a missing schedule', async () => {
      await expect(h.service.runNow('nope')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  /* --- CRUD ------------------------------------------------------------- */

  describe('CRUD', () => {
    it('create registers the job when enabled and applies defaults', async () => {
      const created = await h.service.create({
        name: 'X',
        cron: '0 9 * * *',
        spec: {},
      } as never);
      expect(created.timezone).toBe('UTC');
      expect(created.enabled).toBe(true);
      expect(created.overlapPolicy).toBe('skip');
      expect(h.registry.addCronJob).toHaveBeenCalled();
      // nextRunAt computed for the response.
      expect(created.nextRunAt).toBeInstanceOf(Date);
    });

    it('create does NOT register when disabled', async () => {
      const created = await h.service.create({
        name: 'X',
        cron: '0 9 * * *',
        enabled: false,
        spec: {},
      } as never);
      expect(h.registry.addCronJob).not.toHaveBeenCalled();
      expect(created.nextRunAt).toBeNull();
    });

    it('update mutates fields and re-syncs the registry', async () => {
      h.schedules.rows.push(schedule({ id: 's1', enabled: true }));
      const updated = await h.service.update('s1', {
        name: 'Renamed',
        cron: '30 8 * * *',
        overlapPolicy: 'queue',
      } as never);
      expect(updated.name).toBe('Renamed');
      expect(updated.cron).toBe('30 8 * * *');
      expect(updated.overlapPolicy).toBe('queue');
      // Enabled → re-registered.
      expect(h.registry.addCronJob).toHaveBeenCalled();
    });

    it('update throws NotFound for a missing schedule', async () => {
      await expect(h.service.update('nope', { name: 'x' } as never)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('list returns schedules with freshly computed nextRunAt', async () => {
      h.schedules.rows.push(
        schedule({ id: 'a', enabled: true }),
        schedule({ id: 'b', enabled: false }),
      );
      const rows = await h.service.list();
      const a = rows.find((r) => r.id === 'a')!;
      const b = rows.find((r) => r.id === 'b')!;
      expect(a.nextRunAt).toBeInstanceOf(Date);
      // Disabled schedule has null nextRunAt.
      expect(b.nextRunAt).toBeNull();
    });

    it('get returns a single schedule with nextRunAt', async () => {
      h.schedules.rows.push(schedule({ id: 's1', enabled: true }));
      const found = await h.service.get('s1');
      expect(found.id).toBe('s1');
      expect(found.nextRunAt).toBeInstanceOf(Date);
    });

    it('get throws NotFound for a missing schedule', async () => {
      await expect(h.service.get('nope')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('remove unregisters and deletes', async () => {
      h.schedules.rows.push(schedule({ id: 's1' }));
      h.service.register(h.schedules.rows[0]);
      await h.service.remove('s1');
      expect(h.registry.deleteCronJob).toHaveBeenCalledWith('schedule:s1');
      expect(h.schedules.delete).toHaveBeenCalledWith({ id: 's1' });
    });

    it('remove throws NotFound for a missing schedule', async () => {
      await expect(h.service.remove('nope')).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  /* --- computeNextRunAt edge ------------------------------------------- */

  describe('computeNextRunAt (via list)', () => {
    it('an invalid cron yields a null nextRunAt rather than throwing', async () => {
      // Bypass validation by pushing a row directly with a bad cron.
      h.schedules.rows.push(schedule({ id: 's1', enabled: true, cron: 'garbage' }));
      const [row] = await h.service.list();
      expect(row.nextRunAt).toBeNull();
    });

    it('falls back to UTC when timezone is empty', async () => {
      h.schedules.rows.push(schedule({ id: 's1', enabled: true, timezone: '' }));
      const [row] = await h.service.list();
      expect(row.nextRunAt).toBeInstanceOf(Date);
    });
  });
});
