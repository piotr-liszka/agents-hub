import { defineConfig } from 'vitest/config';
import { agentsHubAliases } from '../../tests/vitest-aliases';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    restoreMocks: true,
    // esbuild drops emitDecoratorMetadata — load reflect-metadata first.
    setupFiles: ['tests/unit-setup.ts'],
    include: ['libs/server-runtime/**/*.spec.ts'],
    exclude: ['**/*.int.spec.ts'],
    coverage: {
      provider: 'v8',
      thresholds: { lines: 80, branches: 75, functions: 80 },
    },
  },
  resolve: {
    alias: agentsHubAliases,
  },
});
