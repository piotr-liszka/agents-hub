import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataSource, type EntityTarget, type ObjectLiteral } from 'typeorm';
import { SnakeNamingStrategy } from 'typeorm-naming-strategies';
import { ENTITIES } from '@agents-hub/server-database';

export interface TestDb {
  ds: DataSource;
  /** Absolute path to the throwaway SQLite file backing this DataSource. */
  path: string;
}

/** Tables never touched by `truncateAll` (TypeORM bookkeeping). */
const SKIP_TABLES = new Set(['migrations', '_typeorm_metadata']);

/**
 * Opens a TypeORM DataSource against a throwaway on-disk SQLite database with
 * `synchronize: true`, so the schema is derived straight from the entity
 * metadata — no migrations, no Docker.
 *
 * An on-disk file (rather than `:memory:`) is deliberate: `createTestApp` boots
 * the real AppModule, which opens its OWN connection from `DATABASE_PATH`. A
 * private `:memory:` database lives per-connection, so the two would not share
 * data; a file is shared by both connections (WAL keeps reads/writes
 * consistent).
 *
 * Entities default to the full `ENTITIES` set from `@agents-hub/server-database`.
 * Every column declares an explicit `type:`, so esbuild dropping
 * `emitDecoratorMetadata` does not break schema generation.
 *
 * Remember to `await disposeTestDb(db)` in an `afterAll` hook.
 */
export async function startTestDb(
  entities: EntityTarget<ObjectLiteral>[] = ENTITIES,
): Promise<TestDb> {
  const path = join(mkdtempSync(join(tmpdir(), 'ah-int-')), 'test.sqlite');
  const ds = new DataSource({
    type: 'better-sqlite3',
    database: path,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    entities: entities as any,
    namingStrategy: new SnakeNamingStrategy(),
    synchronize: true,
    enableWAL: true,
  });
  await ds.initialize();
  return { ds, path };
}

/** Close the connection and delete the throwaway SQLite file (+ WAL sidecars). */
export async function disposeTestDb(db: TestDb): Promise<void> {
  await db.ds.destroy();
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(`${db.path}${suffix}`, { force: true });
  }
}

/**
 * Deletes every row from every table (except TypeORM bookkeeping). Call in
 * `beforeEach`/`afterEach` to get a clean slate between specs without
 * reopening the database. SQLite has no `TRUNCATE`; `DELETE` is equivalent here
 * (ULID primary keys mean there are no identity sequences to reset).
 */
export async function truncateAll(ds: DataSource): Promise<void> {
  const rows: { name: string }[] = await ds.query(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`,
  );
  const tables = rows.map((r) => r.name).filter((name) => !SKIP_TABLES.has(name));
  for (const table of tables) {
    await ds.query(`DELETE FROM "${table}"`);
  }
}

/**
 * SEEDING NOTE — always seed through a repository, never with a raw INSERT.
 *
 * `BaseEntity.assignId` is a TypeORM `@BeforeInsert` hook that generates the
 * ULID primary key. That hook only fires on the repository/entity-manager
 * `save()` path. A raw `ds.query('INSERT ...')` bypasses it and inserts a row
 * with a NULL/empty id (or fails the NOT NULL constraint).
 *
 * Do this:
 *   const repo = ds.getRepository(Project);
 *   const project = repo.create({ name: 'demo', repoPath: '/tmp/demo' });
 *   await repo.save(project); // id is now a fresh ULID
 *
 * Not this:
 *   await ds.query(`INSERT INTO projects (name) VALUES ('demo')`); // no id
 */
