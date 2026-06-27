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

describe('Schedules API (integration)', () => {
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
    ctx.worktrees.diffFiles = 0;
  });

  /** A valid create body for these tests. */
  function validBody(over: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      name: 'Nightly',
      cron: '0 0 * * *',
      spec: { projectId, backendId, prompt: 'nightly job' },
      ...over,
    };
  }

  describe('cron CRUD', () => {
    it('creates, reads, lists, patches and deletes a schedule', async () => {
      const created = await request(ctx.app.getHttpServer())
        .post('/api/schedules')
        .send(validBody());
      expect(created.status).toBe(201);
      expect(created.body.id).toBeTruthy();
      expect(created.body.cron).toBe('0 0 * * *');
      const id = created.body.id;

      const got = await request(ctx.app.getHttpServer()).get(`/api/schedules/${id}`);
      expect(got.status).toBe(200);
      expect(got.body.name).toBe('Nightly');

      const list = await request(ctx.app.getHttpServer()).get('/api/schedules');
      expect(list.status).toBe(200);
      expect(list.body).toHaveLength(1);

      const patched = await request(ctx.app.getHttpServer())
        .patch(`/api/schedules/${id}`)
        .send({ name: 'Nightly v2', enabled: false });
      expect(patched.status).toBe(200);
      expect(patched.body.name).toBe('Nightly v2');
      expect(patched.body.enabled).toBe(false);

      const deleted = await request(ctx.app.getHttpServer()).delete(`/api/schedules/${id}`);
      expect(deleted.status).toBe(204);

      const after = await request(ctx.app.getHttpServer()).get(`/api/schedules/${id}`);
      expect(after.status).toBe(404);
    });

    it('rejects an invalid cron expression with 400', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/schedules')
        .send(validBody({ cron: 'not-a-cron' }));
      expect(res.status).toBe(400);
      expect(res.body.correlationId).toBeTruthy();
    });

    it('rejects a missing name with 400', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/schedules')
        .send(validBody({ name: '' }));
      expect(res.status).toBe(400);
    });

    it('rejects an unknown body field with 400', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/schedules')
        .send(validBody({ bogus: true }));
      expect(res.status).toBe(400);
    });
  });

  describe('POST /api/schedules/:id/run-now', () => {
    it('launches a run immediately through the mocked spawn', async () => {
      const created = await request(ctx.app.getHttpServer())
        .post('/api/schedules')
        .send(validBody({ enabled: false })); // run-now ignores enabled
      const id = created.body.id;

      const res = await request(ctx.app.getHttpServer())
        .post(`/api/schedules/${id}/run-now`)
        .send({});
      expect(res.status).toBe(201);
      // run-now returns the freshly launched (queued) run, or null if skipped.
      expect(res.body).toBeTruthy();
      expect(res.body.id).toBeTruthy();
      expect(res.body.scheduleId).toBe(id);

      // The run drives to completion via the faked ProcessManager.
      const final = await pollRunTerminal(ctx.app, res.body.id);
      expect(final.status).toBe('succeeded');
    });

    it('returns 404 running an unknown schedule', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/schedules/nope/run-now')
        .send({});
      expect(res.status).toBe(404);
    });
  });
});
