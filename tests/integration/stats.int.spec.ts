import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Run } from '@agents-hub/server-database';
import { createTestApp, seedBackend, seedProject, type TestApp } from './test-app';
import { disposeTestDb, truncateAll } from './setup';

/**
 * Exercises GET /api/stats end-to-end against real SQLite. This is the only
 * coverage of the dialect-specific aggregation SQL in StatsService —
 * `json_extract(cost, '$.usd')` for cost sums and a `julianday()` difference for
 * average duration (the unit spec mocks the query builder, so it pins the JS
 * mapping but never runs the SQL).
 */
describe('Stats API (integration)', () => {
  let ctx: TestApp;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.app.close();
    await disposeTestDb(ctx.db);
  });

  beforeEach(async () => {
    await truncateAll(ctx.db.ds);
  });

  it('returns zeroed aggregates with no runs', async () => {
    const res = await request(ctx.app.getHttpServer()).get('/api/stats');

    expect(res.status).toBe(200);
    expect(res.body.totalRuns).toBe(0);
    expect(res.body.totalCostUsd).toBe(0);
    expect(res.body.costByBackendKind).toEqual({});
    expect(res.body.avgDurationMs).toBeNull();
  });

  it('aggregates cost (JSON) and duration (datetime) across runs', async () => {
    const project = await seedProject(ctx.db);
    const backend = await seedBackend(ctx.db, { kind: 'claude' });
    const runs = ctx.db.ds.getRepository(Run);

    const started = new Date('2026-01-01T00:00:00.000Z');
    await runs.save(
      runs.create({
        projectId: project.id,
        backendId: backend.id,
        status: 'succeeded',
        prompt: 'one',
        cost: { usd: 0.25, inputTokens: 100, outputTokens: 50 },
        startedAt: started,
        endedAt: new Date(started.getTime() + 2000), // +2s
      }),
    );
    await runs.save(
      runs.create({
        projectId: project.id,
        backendId: backend.id,
        status: 'failed',
        prompt: 'two',
        cost: { usd: 0.75, inputTokens: 10, outputTokens: 5 },
        startedAt: started,
        endedAt: new Date(started.getTime() + 4000), // +4s
      }),
    );

    const res = await request(ctx.app.getHttpServer()).get('/api/stats');

    expect(res.status).toBe(200);
    expect(res.body.totalRuns).toBe(2);
    expect(res.body.byStatus.succeeded).toBe(1);
    expect(res.body.byStatus.failed).toBe(1);
    // SUM(json_extract(cost, '$.usd')) over both runs.
    expect(res.body.totalCostUsd).toBeCloseTo(1.0, 5);
    // Same sum, grouped by backend kind via the join.
    expect(res.body.costByBackendKind.claude).toBeCloseTo(1.0, 5);
    // AVG of the julianday duration: mean of 2000ms and 4000ms = 3000ms
    // (tolerance covers julianday's floating-point rounding).
    expect(res.body.avgDurationMs).toBeGreaterThanOrEqual(2990);
    expect(res.body.avgDurationMs).toBeLessThanOrEqual(3010);
  });
});
