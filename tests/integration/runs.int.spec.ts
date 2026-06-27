import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

import {
  createTestApp,
  pollRunTerminal,
  seedBackend,
  seedGuestSettings,
  seedPermissionProfile,
  seedProject,
  type TestApp,
} from './test-app';
import { disposeTestDb, truncateAll } from './setup';

describe('Runs API (integration)', () => {
  let ctx: TestApp;
  let projectId: string;
  let backendId: string;

  beforeAll(async () => {
    ctx = await createTestApp();
  });

  afterAll(async () => {
    await ctx.app.close();
    await disposeTestDb(ctx.db);
  });

  beforeEach(async () => {
    await truncateAll(ctx.db.ds);
    await seedGuestSettings(ctx.db);
    await seedPermissionProfile(ctx.db);
    projectId = (await seedProject(ctx.db)).id;
    backendId = (await seedBackend(ctx.db)).id;
    // Default: the worktree reports no changes → runs settle `succeeded`.
    ctx.worktrees.diffFiles = 0;
  });

  describe('POST /api/runs', () => {
    it('creates a run, drives it through the mocked spawn to a terminal state', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/runs')
        .send({ projectId, backendId, prompt: 'do the thing' });

      expect(res.status).toBe(201);
      expect(res.body.id).toBeTruthy();
      expect(res.body.projectId).toBe(projectId);
      // Launch is fire-and-forget: the POST returns a non-terminal status.
      expect(['queued', 'running']).toContain(res.body.status);

      const final = await pollRunTerminal(ctx.app, res.body.id);
      expect(final.status).toBe('succeeded');
      expect(final.summary).toBe('All done.');
    });

    it('settles awaiting_review when the worktree diff reports changed files', async () => {
      ctx.worktrees.diffFiles = 3;

      const res = await request(ctx.app.getHttpServer())
        .post('/api/runs')
        .send({ projectId, backendId, prompt: 'edit files' });
      expect(res.status).toBe(201);

      const final = await pollRunTerminal(ctx.app, res.body.id);
      expect(final.status).toBe('awaiting_review');
    });

    it('rejects a missing prompt with 400', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/runs')
        .send({ projectId, backendId });
      expect(res.status).toBe(400);
    });

    it('rejects an unknown body field with 400 (forbidNonWhitelisted)', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/runs')
        .send({ projectId, backendId, prompt: 'x', bogus: 1 });
      expect(res.status).toBe(400);
    });

    it('returns 404 with a correlationId for a missing project', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/runs')
        .send({ projectId: 'nope', backendId, prompt: 'x' });
      expect(res.status).toBe(404);
      expect(res.body.correlationId).toBeTruthy();
      expect(res.headers['x-correlation-id']).toBe(res.body.correlationId);
    });

    it('returns 404 for a missing backend', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/runs')
        .send({ projectId, backendId: 'nope', prompt: 'x' });
      expect(res.status).toBe(404);
    });
  });

  describe('GET /api/runs/:id and listing', () => {
    it('returns the persisted event stream in seq order', async () => {
      const created = await request(ctx.app.getHttpServer())
        .post('/api/runs')
        .send({ projectId, backendId, prompt: 'stream me' });
      await pollRunTerminal(ctx.app, created.body.id);

      const res = await request(ctx.app.getHttpServer()).get(`/api/runs/${created.body.id}/events`);
      expect(res.status).toBe(200);
      const kinds = res.body.map((e: { type: string }) => e.type);
      expect(kinds).toEqual(['run_started', 'assistant_message', 'run_result']);
      // seqs are monotonic.
      expect(res.body.map((e: { seq: number }) => e.seq)).toEqual([0, 1, 2]);
    });

    it('supports incremental ?afterSeq= fetch', async () => {
      const created = await request(ctx.app.getHttpServer())
        .post('/api/runs')
        .send({ projectId, backendId, prompt: 'incremental' });
      await pollRunTerminal(ctx.app, created.body.id);

      const res = await request(ctx.app.getHttpServer()).get(
        `/api/runs/${created.body.id}/events?afterSeq=0`,
      );
      expect(res.status).toBe(200);
      expect(res.body.map((e: { seq: number }) => e.seq)).toEqual([1, 2]);
    });

    it('filters the list by status', async () => {
      const a = await request(ctx.app.getHttpServer())
        .post('/api/runs')
        .send({ projectId, backendId, prompt: 'a' });
      await pollRunTerminal(ctx.app, a.body.id);

      const res = await request(ctx.app.getHttpServer()).get('/api/runs?status=succeeded');
      expect(res.status).toBe(200);
      expect(res.body.items.length).toBe(1);
      expect(res.body.items[0].status).toBe('succeeded');
      expect(res.body.total).toBe(1);

      const none = await request(ctx.app.getHttpServer()).get('/api/runs?status=failed');
      expect(none.body.items.length).toBe(0);
    });

    it('returns 404 for a non-existent run id', async () => {
      const res = await request(ctx.app.getHttpServer()).get('/api/runs/does-not-exist');
      expect(res.status).toBe(404);
      expect(res.body.correlationId).toBeTruthy();
    });
  });

  describe('GET /api/runs/:id/gate', () => {
    it('returns the gate dry-run shape for a reviewable run', async () => {
      ctx.worktrees.diffFiles = 2; // → awaiting_review with an isolation worktree
      const created = await request(ctx.app.getHttpServer())
        .post('/api/runs')
        .send({ projectId, backendId, prompt: 'gate me' });
      await pollRunTerminal(ctx.app, created.body.id);

      const res = await request(ctx.app.getHttpServer()).get(`/api/runs/${created.body.id}/gate`);
      expect(res.status).toBe(200);
      expect(typeof res.body.passed).toBe('boolean');
      expect(Array.isArray(res.body.reasons)).toBe(true);
    });
  });

  describe('POST /api/runs/:id/approve', () => {
    it('approves a reviewable run with force and merges via the worktree service', async () => {
      ctx.worktrees.diffFiles = 1; // → awaiting_review
      const created = await request(ctx.app.getHttpServer())
        .post('/api/runs')
        .send({ projectId, backendId, prompt: 'approve me' });
      await pollRunTerminal(ctx.app, created.body.id);

      const res = await request(ctx.app.getHttpServer())
        .post(`/api/runs/${created.body.id}/approve?force=true`)
        .send({});
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('succeeded');
    });

    it('returns 400 when approving a run that is not awaiting review', async () => {
      // A no-change run settles `succeeded`, never awaiting_review.
      const created = await request(ctx.app.getHttpServer())
        .post('/api/runs')
        .send({ projectId, backendId, prompt: 'no changes' });
      await pollRunTerminal(ctx.app, created.body.id);

      const res = await request(ctx.app.getHttpServer())
        .post(`/api/runs/${created.body.id}/approve?force=true`)
        .send({});
      expect(res.status).toBe(400);
      expect(res.body.correlationId).toBeTruthy();
    });
  });
});
