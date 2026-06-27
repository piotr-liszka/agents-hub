import { SnakeNamingStrategy } from 'typeorm-naming-strategies';
import type { BetterSqlite3ConnectionOptions } from 'typeorm/driver/better-sqlite3/BetterSqlite3ConnectionOptions';
import { buildDataSourceOptions, DEFAULT_DB_PATH } from './data-source-options';
import { ENTITIES } from './entities';

/**
 * Unit tests for {@link buildDataSourceOptions}. Pure mapping of an env object
 * to TypeORM `DataSourceOptions`; we pass fake env objects (never the real
 * `process.env`).
 */
describe('buildDataSourceOptions', () => {
  /** Narrow the union return to the better-sqlite3 shape for field assertions. */
  const sqlite = (env: Record<string, string | undefined>) =>
    buildDataSourceOptions(env) as BetterSqlite3ConnectionOptions;

  describe('database path', () => {
    it('defaults to the local .data/ file when DATABASE_PATH is unset', () => {
      const opts = sqlite({});

      expect(opts.type).toBe('better-sqlite3');
      expect(opts.database).toBe(DEFAULT_DB_PATH);
    });

    it('uses DATABASE_PATH when provided (e.g. :memory: for tests)', () => {
      expect(sqlite({ DATABASE_PATH: ':memory:' }).database).toBe(':memory:');
      expect(sqlite({ DATABASE_PATH: '/var/data/hub.sqlite' }).database).toBe(
        '/var/data/hub.sqlite',
      );
    });
  });

  describe('shared options', () => {
    it('wires all entities, snake naming, synchronize off, WAL on', () => {
      const opts = sqlite({});

      expect(opts.entities).toBe(ENTITIES);
      expect(opts.namingStrategy).toBeInstanceOf(SnakeNamingStrategy);
      expect(opts.synchronize).toBe(false);
      expect(opts.enableWAL).toBe(true);
      // Never auto-runs migrations from this builder.
      expect(opts.migrations).toBeUndefined();
    });

    it('enables logging only when DB_LOGGING === "true"', () => {
      expect(sqlite({ DB_LOGGING: 'true' }).logging).toBe(true);
      expect(sqlite({ DB_LOGGING: 'false' }).logging).toBe(false);
      expect(sqlite({ DB_LOGGING: '1' }).logging).toBe(false);
      expect(sqlite({}).logging).toBe(false);
    });
  });
});
