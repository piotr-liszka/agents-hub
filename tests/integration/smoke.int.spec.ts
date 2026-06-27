import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { disposeTestDb, startTestDb, type TestDb } from './setup';

/**
 * Proves the TypeORM harness opens a throwaway SQLite database (no Docker) and
 * synchronizes the schema from entity metadata. Real integration specs live
 * next to their features as `*.int.spec.ts`.
 */
describe('integration harness smoke test', () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await startTestDb();
  });

  afterAll(async () => {
    if (db) await disposeTestDb(db);
  });

  it('opens the database and runs a query', async () => {
    const rows = await db.ds.query('SELECT 1 AS ok');
    expect(rows[0].ok).toBe(1);
  });

  it('synchronized the entity schema (projects table exists)', async () => {
    const rows: { name: string }[] = await db.ds.query(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'projects'`,
    );
    expect(rows.length).toBe(1);
  });
});
