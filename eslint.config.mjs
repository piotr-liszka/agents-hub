import nx from '@nx/eslint-plugin';

export default [
  ...nx.configs['flat/base'],
  ...nx.configs['flat/typescript'],
  ...nx.configs['flat/javascript'],
  {
    ignores: ['**/dist', '**/out-tsc'],
  },
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.jsx'],
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        {
          enforceBuildableLibDependency: true,
          allow: [
            '^.*/eslint(\\.base)?\\.config\\.[cm]?[jt]s$',
            // The TypeORM migration CLI (db:migrate) runs via
            // typeorm-ts-node-commonjs WITHOUT tsconfig-paths/register, so the
            // datasource bootstrap must deep-import server-database by relative
            // path rather than the @agents-hub alias. Intentional + load-bearing.
            'libs/server-database/src',
            // Vitest configs share one alias-builder helper under tests/ (esbuild
            // ignores tsconfig paths, so each config imports it by relative path).
            'tests/vitest-aliases',
          ],
          // Layered scopes (innermost first):
          //   scope:shared  — framework-agnostic types/constants; depends on nothing else.
          //   scope:server  — backend libs (server-*); may use other server libs + shared.
          //   scope:app     — backend composition roots (api, cli); server libs + shared.
          //   scope:web     — the Angular frontend; may use shared (+ future web-* libs).
          // Real graph this must keep legal:
          //   server-workflows → server-runs → server-runtime/worktrees/database,
          //   all server-* → shared, api → every server-*, cli → server-database,
          //   web → shared.
          // (Frontend lib extraction — web-* — is the web pass; the web→shared
          //  edge already exists and must stay legal.)
          depConstraints: [
            {
              sourceTag: 'scope:shared',
              onlyDependOnLibsWithTags: ['scope:shared'],
            },
            {
              sourceTag: 'scope:server',
              onlyDependOnLibsWithTags: ['scope:server', 'scope:shared'],
            },
            {
              sourceTag: 'scope:app',
              onlyDependOnLibsWithTags: ['scope:app', 'scope:server', 'scope:shared'],
            },
            {
              sourceTag: 'scope:web',
              onlyDependOnLibsWithTags: ['scope:web', 'scope:shared'],
            },
            // Type layering (ANDed with the scope rules above). Keeps the web
            // feature libs isolated from one another: a feature may use the UI
            // and util layers + shared, but never another feature. The layers,
            // outermost first:
            //   type:app     — composition roots (apps/web, apps/api, cli); may
            //                  use anything ('*'). The scope rules above still
            //                  enforce the web/server/shared separation, so a
            //                  permissive allow-list here is intentional.
            //   type:feature — web-dashboard/settings/projects; may use
            //                   type:ui, type:util, scope:shared — NOT another
            //                   feature.
            //   type:ui      — web-ui presentational components; uses type:util
            //                   + scope:shared.
            //   type:util    — web-shared (services/format/dtos); uses only
            //                   scope:shared.
            // Backend libs carry no type:* tag, so the feature/ui/util rules
            // below never touch them; the '*' on type:app keeps the backend
            // composition roots (which depend on untagged server-* libs) legal.
            {
              sourceTag: 'type:app',
              onlyDependOnLibsWithTags: ['*'],
            },
            {
              sourceTag: 'type:feature',
              onlyDependOnLibsWithTags: ['type:ui', 'type:util', 'scope:shared'],
            },
            {
              sourceTag: 'type:ui',
              onlyDependOnLibsWithTags: ['type:util', 'scope:shared'],
            },
            {
              sourceTag: 'type:util',
              onlyDependOnLibsWithTags: ['scope:shared'],
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      '**/*.ts',
      '**/*.tsx',
      '**/*.cts',
      '**/*.mts',
      '**/*.js',
      '**/*.jsx',
      '**/*.cjs',
      '**/*.mjs',
    ],
    // Override or add rules here
    rules: {},
  },
];
