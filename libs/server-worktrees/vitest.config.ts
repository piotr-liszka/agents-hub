import { defineConfig } from 'vitest/config';
import { agentsHubAliases } from '../../tests/vitest-aliases';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    restoreMocks: true,
    // esbuild drops emitDecoratorMetadata — load reflect-metadata first.
    setupFiles: ['tests/unit-setup.ts'],
    include: ['libs/server-worktrees/**/*.spec.ts'],
    exclude: ['**/*.int.spec.ts'],
    coverage: {
      provider: 'v8',
      include: ['libs/server-worktrees/src/lib/**'],
      exclude: ['**/*.spec.ts', '**/*.dto.ts'],
      thresholds: { lines: 80, branches: 70, functions: 80 },
    },
  },
  resolve: {
    alias: agentsHubAliases,
  },
});
