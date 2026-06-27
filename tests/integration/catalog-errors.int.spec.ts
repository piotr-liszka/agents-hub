import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import {
  createTestApp,
  seedBackend,
  seedPermissionProfile,
  seedProject,
  type TestApp,
} from './test-app';
import { disposeTestDb, truncateAll } from './setup';

describe('Catalog + error-filter API (integration)', () => {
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

  describe('read-only catalog endpoints', () => {
    it('GET /api/backends returns an array of seeded backends', async () => {
      await seedBackend(ctx.db, { kind: 'claude', label: 'Claude' });
      await seedBackend(ctx.db, { kind: 'gemini', label: 'Gemini' });

      const res = await request(ctx.app.getHttpServer()).get('/api/backends');

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body).toHaveLength(2);
      // Ordered by kind ASC.
      expect(res.body.map((b: { kind: string }) => b.kind)).toEqual(['claude', 'gemini']);
    });

    it('GET /api/projects returns an array of seeded projects', async () => {
      await seedProject(ctx.db, { name: 'alpha' });
      await seedProject(ctx.db, { name: 'beta' });

      const res = await request(ctx.app.getHttpServer()).get('/api/projects');

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.map((p: { name: string }) => p.name)).toEqual(['alpha', 'beta']);
    });

    it('GET /api/permission-profiles returns an array', async () => {
      await seedPermissionProfile(ctx.db, { name: 'read-only', label: 'Read Only' });

      const res = await request(ctx.app.getHttpServer()).get('/api/permission-profiles');

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body[0].name).toBe('read-only');
    });

    it('returns an empty array when nothing is seeded', async () => {
      const res = await request(ctx.app.getHttpServer()).get('/api/backends');
      expect(res.status).toBe(200);
      expect(res.body).toEqual([]);
    });
  });

  describe('HttpExceptionFilter + correlation-id middleware', () => {
    it('adds a correlationId + x-correlation-id header to a 404', async () => {
      const res = await request(ctx.app.getHttpServer()).get('/api/runs/missing');

      expect(res.status).toBe(404);
      expect(res.body.correlationId).toBeTruthy();
      expect(res.headers['x-correlation-id']).toBe(res.body.correlationId);
    });

    it('mints a distinct correlationId per request', async () => {
      const a = await request(ctx.app.getHttpServer()).get('/api/runs/missing');
      const b = await request(ctx.app.getHttpServer()).get('/api/runs/missing');

      expect(a.body.correlationId).toBeTruthy();
      expect(b.body.correlationId).toBeTruthy();
      expect(a.body.correlationId).not.toBe(b.body.correlationId);
    });
  });
});
