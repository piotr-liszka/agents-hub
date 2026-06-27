import type { Repository } from 'typeorm';
import type { AgentBackend, Run } from '@agents-hub/server-database';
import { StatsService } from './stats.service';

/**
 * Unit tests for {@link StatsService}. The service issues five separate
 * `createQueryBuilder` chains; we hand each `createQueryBuilder()` call a fresh
 * chainable mock whose terminal method (`getRawMany` / `getRawOne` /
 * `getCount`) resolves to the next queued canned result, in call order. This
 * pins the JS-side MAPPING of raw rows into the Stats shape — the SQL itself is
 * exercised by the integration suite.
 */
describe('StatsService', () => {
  /** A chainable query-builder mock: every fluent method returns `this`. */
  function makeQb(terminal: { getRawMany?: unknown; getRawOne?: unknown; getCount?: unknown }) {
    const qb: Record<string, unknown> = {};
    for (const m of ['select', 'addSelect', 'groupBy', 'where', 'andWhere', 'innerJoin']) {
      qb[m] = vi.fn(() => qb);
    }
    qb['getRawMany'] = vi.fn(async () => terminal.getRawMany ?? []);
    qb['getRawOne'] = vi.fn(async () => terminal.getRawOne ?? undefined);
    qb['getCount'] = vi.fn(async () => terminal.getCount ?? 0);
    return qb;
  }

  /**
   * Build the service with the five query-builder results the `get()` flow
   * consumes, in order: statusRows, costRow, last7dCount, backendRows, durRow.
   */
  function buildService(results: {
    statusRows?: Array<{ status: string; count: string }>;
    costRow?: { sum: string } | undefined;
    last7dCount?: number;
    backendRows?: Array<{ kind: string; sum: string }>;
    durRow?: { avg: string | null } | undefined;
  }): StatsService {
    const queue = [
      makeQb({ getRawMany: results.statusRows ?? [] }),
      makeQb({ getRawOne: results.costRow }),
      makeQb({ getCount: results.last7dCount ?? 0 }),
      makeQb({ getRawMany: results.backendRows ?? [] }),
      makeQb({ getRawOne: results.durRow }),
    ];
    let i = 0;
    const runs = {
      createQueryBuilder: vi.fn(() => queue[i++]),
    } as unknown as Repository<Run>;
    const backends = {} as unknown as Repository<AgentBackend>;
    return new StatsService(runs, backends);
  }

  it('maps a fully-populated result set into the Stats shape', async () => {
    const service = buildService({
      statusRows: [
        { status: 'succeeded', count: '10' },
        { status: 'failed', count: '3' },
        { status: 'running', count: '2' },
      ],
      costRow: { sum: '12.5' },
      last7dCount: 7,
      backendRows: [
        { kind: 'claude', sum: '10' },
        { kind: 'gemini', sum: '2.5' },
      ],
      durRow: { avg: '1234.6' },
    });

    const stats = await service.get();

    expect(stats.totalRuns).toBe(15); // 10 + 3 + 2
    expect(stats.totalCostUsd).toBe(12.5);
    expect(stats.last7dRuns).toBe(7);
    expect(stats.costByBackendKind).toEqual({ claude: 10, gemini: 2.5 });
    expect(stats.avgDurationMs).toBe(1235); // rounded
  });

  it('defaults every status to 0 and fills in only the reported ones', async () => {
    const service = buildService({
      statusRows: [
        { status: 'succeeded', count: '4' },
        { status: 'queued', count: '1' },
      ],
    });

    const stats = await service.get();

    expect(stats.byStatus).toEqual({
      queued: 1,
      running: 0,
      awaiting_plan_approval: 0,
      awaiting_review: 0,
      succeeded: 4,
      failed: 0,
      cancelled: 0,
      rejected: 0,
    });
    expect(stats.totalRuns).toBe(5);
  });

  it('ignores group-by rows for statuses not in the known set (but still totals them)', async () => {
    const service = buildService({
      statusRows: [
        { status: 'succeeded', count: '2' },
        { status: 'mystery_status', count: '9' },
      ],
    });

    const stats = await service.get();

    // Unknown status is not written into byStatus...
    expect(stats.byStatus).not.toHaveProperty('mystery_status');
    expect(stats.byStatus.succeeded).toBe(2);
    // ...but its count still contributes to totalRuns (sum over raw rows).
    expect(stats.totalRuns).toBe(11);
  });

  it('treats a missing cost row as 0 total cost', async () => {
    const service = buildService({ costRow: undefined });

    const stats = await service.get();

    expect(stats.totalCostUsd).toBe(0);
  });

  it('returns avgDurationMs = null when the avg is null', async () => {
    const service = buildService({ durRow: { avg: null } });

    const stats = await service.get();

    expect(stats.avgDurationMs).toBeNull();
  });

  it('returns avgDurationMs = null when the duration row is absent', async () => {
    const service = buildService({ durRow: undefined });

    const stats = await service.get();

    expect(stats.avgDurationMs).toBeNull();
  });

  it('produces an empty costByBackendKind map when no backend rows return', async () => {
    const service = buildService({ backendRows: [] });

    const stats = await service.get();

    expect(stats.costByBackendKind).toEqual({});
  });

  it('returns all-zero defaults for an empty database', async () => {
    const service = buildService({});

    const stats = await service.get();

    expect(stats.totalRuns).toBe(0);
    expect(stats.totalCostUsd).toBe(0);
    expect(stats.last7dRuns).toBe(0);
    expect(stats.avgDurationMs).toBeNull();
    expect(stats.costByBackendKind).toEqual({});
    expect(Object.values(stats.byStatus).every((n) => n === 0)).toBe(true);
  });
});
