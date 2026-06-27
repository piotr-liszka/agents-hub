import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  createTestApp,
  seedBackend,
  seedGuestSettings,
  seedProject,
  type TestApp,
} from './test-app';
import { disposeTestDb, truncateAll } from './setup';

describe('Health + Settings API (integration)', () => {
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

  describe('GET /api/health', () => {
    it('returns 200 with the health shape and live counts', async () => {
      await seedProject(ctx.db);
      await seedBackend(ctx.db);

      const res = await request(ctx.app.getHttpServer()).get('/api/health');

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ok');
      expect(typeof res.body.version).toBe('string');
      expect(typeof res.body.uptimeSec).toBe('number');
      expect(res.body.backends).toBe(1);
      expect(res.body.projects).toBe(1);
    });
  });

  describe('GET /api/settings', () => {
    it('returns the seeded guest settings', async () => {
      await seedGuestSettings(ctx.db, { theme: 'system' });

      const res = await request(ctx.app.getHttpServer()).get('/api/settings');

      expect(res.status).toBe(200);
      expect(res.body.id).toBe('guest');
      expect(res.body.theme).toBe('system');
      expect(res.body.isolationMode).toBe('worktree');
    });

    it('returns 404 with a correlationId when settings are not seeded', async () => {
      const res = await request(ctx.app.getHttpServer()).get('/api/settings');

      expect(res.status).toBe(404);
      expect(res.body.correlationId).toBeTruthy();
      expect(res.headers['x-correlation-id']).toBe(res.body.correlationId);
    });
  });

  describe('PATCH /api/settings', () => {
    beforeEach(async () => {
      await seedGuestSettings(ctx.db);
    });

    it('applies a valid patch and persists it', async () => {
      const res = await request(ctx.app.getHttpServer())
        .patch('/api/settings')
        .send({ theme: 'dark', concurrencyLimit: 2 });

      expect(res.status).toBe(200);
      expect(res.body.theme).toBe('dark');
      expect(res.body.concurrencyLimit).toBe(2);

      // Persisted: a fresh GET reflects the change.
      const after = await request(ctx.app.getHttpServer()).get('/api/settings');
      expect(after.body.theme).toBe('dark');
      expect(after.body.concurrencyLimit).toBe(2);
    });

    it('rejects an unknown field with 400 carrying a correlationId + header', async () => {
      const res = await request(ctx.app.getHttpServer())
        .patch('/api/settings')
        .send({ notAField: true });

      expect(res.status).toBe(400);
      expect(res.body.correlationId).toBeTruthy();
      expect(res.headers['x-correlation-id']).toBe(res.body.correlationId);
    });

    it('rejects an out-of-range value with 400', async () => {
      const res = await request(ctx.app.getHttpServer())
        .patch('/api/settings')
        .send({ concurrencyLimit: 0 });

      expect(res.status).toBe(400);
    });

    it('honors an inbound x-correlation-id and echoes it back', async () => {
      const res = await request(ctx.app.getHttpServer())
        .patch('/api/settings')
        .set('x-correlation-id', 'caller-supplied-id')
        .send({ notAField: true });

      expect(res.status).toBe(400);
      expect(res.headers['x-correlation-id']).toBe('caller-supplied-id');
      expect(res.body.correlationId).toBe('caller-supplied-id');
    });
  });
});
