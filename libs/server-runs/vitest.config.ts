import { defineConfig } from 'vitest/config';
import { agentsHubAliases } from '../../tests/vitest-aliases';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    restoreMocks: true,
    // esbuild drops emitDecoratorMetadata — load reflect-metadata first.
    setupFiles: ['tests/unit-setup.ts'],
    include: ['libs/server-runs/**/*.spec.ts'],
    exclude: ['**/*.int.spec.ts'],
    coverage: {
      provider: 'v8',
      // Scope coverage to this lib's own sources — without `include`, v8 also
      // counts every transitively-imported workspace file (entities, runtime
      // adapters) and dilutes the numbers far below the real figure.
      include: ['libs/server-runs/src/lib/**/*.ts'],
      exclude: ['**/*.spec.ts', '**/*.dto.ts'],
      thresholds: { lines: 80, branches: 75, functions: 80 },
    },
  },
  resolve: {
    alias: agentsHubAliases,
  },
});
