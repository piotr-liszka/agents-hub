import { defineConfig } from 'vitest/config';
import { agentsHubAliases } from '../../tests/vitest-aliases';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    restoreMocks: true,
    // esbuild drops emitDecoratorMetadata — load reflect-metadata first.
    setupFiles: ['tests/unit-setup.ts'],
    include: ['libs/server-schedules/**/*.spec.ts'],
    exclude: ['**/*.int.spec.ts'],
    coverage: {
      provider: 'v8',
      // Scope coverage to this lib's own sources; otherwise transitively
      // imported entity/source files (resolved via alias) skew the numbers.
      include: ['libs/server-schedules/src/**/*.ts'],
      exclude: [
        '**/*.spec.ts',
        '**/index.ts',
        '**/*.module.ts',
        '**/*.dto.ts',
        '**/*.controller.ts',
      ],
      thresholds: { lines: 80, branches: 75, functions: 80 },
    },
  },
  resolve: {
    alias: agentsHubAliases,
  },
});
