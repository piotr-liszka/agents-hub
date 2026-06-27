import 'reflect-metadata';
import { config as loadEnv } from 'dotenv';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
// Relative import (NOT the @agents-hub alias) so the TypeORM ts-node CLI
// resolves it without needing path-mapping support.
import { buildDataSourceOptions } from '../../../../libs/server-database/src';

loadEnv(); // load .env from the repo root (cwd when scripts run)

export default new DataSource({
  ...buildDataSourceOptions(process.env),
  migrations: [join(__dirname, 'migrations', '*.{ts,js}')],
  migrationsTableName: 'migrations',
});
