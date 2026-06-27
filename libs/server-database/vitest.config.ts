import { defineConfig } from 'vitest/config';
import { agentsHubAliases } from '../../tests/vitest-aliases';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    restoreMocks: true,
    // esbuild drops emitDecoratorMetadata — load reflect-metadata first.
    setupFiles: ['tests/unit-setup.ts'],
    include: ['libs/server-database/**/*.spec.ts'],
    exclude: ['**/*.int.spec.ts'],
    coverage: {
      provider: 'v8',
      // Scope coverage to the two units under test (the connection-options
      // builder + the BaseEntity ULID hook). The other entity classes are
      // declarative TypeORM column/relation definitions exercised by the
      // integration suite, not these unit tests.
      include: [
        'libs/server-database/src/lib/data-source-options.ts',
        'libs/server-database/src/lib/entities/base.entity.ts',
      ],
      exclude: ['**/*.spec.ts', '**/*.dto.ts', '**/*.module.ts'],
      thresholds: { lines: 80, branches: 70, functions: 80 },
    },
  },
  resolve: {
    alias: agentsHubAliases,
  },
});
