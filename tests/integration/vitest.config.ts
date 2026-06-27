import { defineConfig } from 'vitest/config';
import swc from 'unplugin-swc';
import { agentsHubAliases } from '../vitest-aliases';

export default defineConfig({
  // Transform with SWC (not esbuild) so `emitDecoratorMetadata` is honored.
  // The real app is built with full decorator metadata; without this, esbuild
  // drops `design:paramtypes` and Nest injects `undefined` for any provider
  // that is constructor-injected by type (e.g. SettingsController →
  // SettingsService), so booting the real AppModule fails at request time.
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    globals: true,
    environment: 'node',
    restoreMocks: true,
    // esbuild drops emitDecoratorMetadata — load reflect-metadata first so
    // TypeORM entity/column decorators register their design types.
    setupFiles: ['tests/unit-setup.ts'],
    include: ['**/*.int.spec.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
  resolve: {
    alias: agentsHubAliases,
  },
});
