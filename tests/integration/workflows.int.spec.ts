import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  createTestApp,
  seedBackend,
  seedGuestSettings,
  seedPermissionProfile,
  seedProject,
  type TestApp,
} from './test-app';
import { disposeTestDb, truncateAll } from './setup';

/** A minimal valid sequential workflow config (one step). */
const sequentialConfig = {
  steps: [{ key: 'implement', promptTemplate: 'Do {{input.prompt}}' }],
};

describe('Workflows API (integration)', () => {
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
    await seedGuestSettings(ctx.db);
    await seedPermissionProfile(ctx.db);
  });

  describe('template CRUD', () => {
    it('creates, reads, lists, patches and deletes a workflow template', async () => {
      // Create
      const created = await request(ctx.app.getHttpServer())
        .post('/api/workflows')
        .send({ name: 'Refactor', kind: 'sequential', config: sequentialConfig });
      expect(created.status).toBe(201);
      expect(created.body.id).toBeTruthy();
      expect(created.body.kind).toBe('sequential');
      const id = created.body.id;

      // Read one
      const got = await request(ctx.app.getHttpServer()).get(`/api/workflows/${id}`);
      expect(got.status).toBe(200);
      expect(got.body.name).toBe('Refactor');

      // List
      const list = await request(ctx.app.getHttpServer()).get('/api/workflows');
      expect(list.status).toBe(200);
      expect(list.body).toHaveLength(1);

      // Patch
      const patched = await request(ctx.app.getHttpServer())
        .patch(`/api/workflows/${id}`)
        .send({ name: 'Refactor v2' });
      expect(patched.status).toBe(200);
      expect(patched.body.name).toBe('Refactor v2');

      // Delete → 204
      const deleted = await request(ctx.app.getHttpServer()).delete(`/api/workflows/${id}`);
      expect(deleted.status).toBe(204);

      const after = await request(ctx.app.getHttpServer()).get(`/api/workflows/${id}`);
      expect(after.status).toBe(404);
    });

    it('rejects a create missing the required name with 400', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/workflows')
        .send({ kind: 'sequential', config: sequentialConfig });
      expect(res.status).toBe(400);
    });

    it('rejects an invalid kind with 400', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/workflows')
        .send({ name: 'x', kind: 'not-a-kind', config: {} });
      expect(res.status).toBe(400);
    });

    it('rejects a sequential config with no steps (structural validation) with 400', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/workflows')
        .send({ name: 'empty', kind: 'sequential', config: { steps: [] } });
      expect(res.status).toBe(400);
    });

    it('returns 404 deleting an unknown workflow', async () => {
      const res = await request(ctx.app.getHttpServer()).delete('/api/workflows/nope');
      expect(res.status).toBe(404);
    });
  });

  describe('POST /api/workflows/:id/launch', () => {
    let workflowId: string;

    beforeEach(async () => {
      const created = await request(ctx.app.getHttpServer())
        .post('/api/workflows')
        .send({ name: 'Seq', kind: 'sequential', config: sequentialConfig });
      workflowId = created.body.id;
    });

    it('returns 400 launching a sequential template without projectId', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post(`/api/workflows/${workflowId}/launch`)
        .send({ prompt: 'go' });
      expect(res.status).toBe(400);
      expect(res.body.correlationId).toBeTruthy();
    });

    it('launches with a projectId and returns a running workflow run', async () => {
      await seedBackend(ctx.db);
      const projectId = (await seedProject(ctx.db)).id;

      const res = await request(ctx.app.getHttpServer())
        .post(`/api/workflows/${workflowId}/launch`)
        .send({ prompt: 'go', projectId });

      expect(res.status).toBe(201);
      expect(res.body.id).toBeTruthy();
      expect(res.body.workflowId).toBe(workflowId);
      expect(res.body.status).toBe('running');
    });

    it('returns 404 launching an unknown workflow', async () => {
      const res = await request(ctx.app.getHttpServer())
        .post('/api/workflows/nope/launch')
        .send({ prompt: 'go', projectId: 'p' });
      expect(res.status).toBe(404);
    });
  });
});
