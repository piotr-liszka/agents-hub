import * as path from 'path';

/**
 * Shared Vitest alias map for the `@agents-hub/*` workspace packages.
 *
 * esbuild (Vitest's transformer) ignores tsconfig `paths`, so every backend
 * `vitest.config.ts` must point each `@agents-hub/<name>` import at the lib's
 * source entry. Importing this single map keeps per-lib configs from drifting.
 *
 * Paths are ABSOLUTE (resolved from this file's location, which is
 * `<workspaceRoot>/tests/vitest-aliases.ts`), so any config at any depth can
 * `import { agentsHubAliases } from '../../tests/vitest-aliases'` and spread it
 * straight into `resolve.alias`.
 *
 * Keep in sync with the `paths` map in `tsconfig.base.json`.
 */
const WORKSPACE_ROOT = path.resolve(__dirname, '..');

const lib = (name: string): string => path.resolve(WORKSPACE_ROOT, 'libs', name, 'src/index.ts');

export const agentsHubAliases: Record<string, string> = {
  // shared
  '@agents-hub/shared': lib('shared'),
  // server libs
  '@agents-hub/server-auth': lib('server-auth'),
  '@agents-hub/server-database': lib('server-database'),
  '@agents-hub/server-runtime': lib('server-runtime'),
  '@agents-hub/server-worktrees': lib('server-worktrees'),
  '@agents-hub/server-stats': lib('server-stats'),
  '@agents-hub/server-settings': lib('server-settings'),
  '@agents-hub/server-permissions': lib('server-permissions'),
  '@agents-hub/server-catalog': lib('server-catalog'),
  '@agents-hub/server-runs': lib('server-runs'),
  '@agents-hub/server-workflows': lib('server-workflows'),
  '@agents-hub/server-schedules': lib('server-schedules'),
  '@agents-hub/server-realtime': lib('server-realtime'),
  '@agents-hub/server-recording': lib('server-recording'),
  // web libs
  '@agents-hub/web-shared': lib('web-shared'),
  '@agents-hub/web-ui': lib('web-ui'),
  '@agents-hub/web-settings': lib('web-settings'),
  '@agents-hub/web-dashboard': lib('web-dashboard'),
  '@agents-hub/web-projects': lib('web-projects'),
};
