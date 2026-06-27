import type { DataSourceOptions } from 'typeorm';
import { SnakeNamingStrategy } from 'typeorm-naming-strategies';
import { ENTITIES } from './entities';

type Env = Record<string, string | undefined>;

/** Default on-disk location for the SQLite database (relative to cwd). */
export const DEFAULT_DB_PATH = '.data/agents-hub.sqlite';

/**
 * Build TypeORM connection options from the environment.
 *
 * The hub is a local-first, single-user tool, so it runs on an embedded SQLite
 * file — no database server, no Docker. `DATABASE_PATH` overrides the location
 * (e.g. `:memory:` for tests); the default lives under the gitignored `.data/`
 * directory at the workspace root.
 *
 * Note: `migrations` is intentionally omitted here — the CLI data-source
 * (apps/cli) adds the migrations glob; the runtime (api) never runs migrations.
 */
export function buildDataSourceOptions(env: Env = process.env): DataSourceOptions {
  return {
    type: 'better-sqlite3',
    database: env['DATABASE_PATH'] ?? DEFAULT_DB_PATH,
    entities: ENTITIES,
    namingStrategy: new SnakeNamingStrategy(),
    synchronize: false,
    logging: env['DB_LOGGING'] === 'true',
    // SQLite is single-writer. WAL lets reads run concurrently with the writer,
    // and busy_timeout makes brief write contention wait rather than throw
    // SQLITE_BUSY — suits the daemon's parallel run-event writers.
    enableWAL: true,
    prepareDatabase: (db) => {
      db.pragma('busy_timeout = 5000');
    },
  };
}
