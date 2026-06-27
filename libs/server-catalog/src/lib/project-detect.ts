import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { ProjectDetected } from '@agents-hub/shared';

/**
 * Repo-relative favicon locations checked in order (first existing wins). Covers
 * the common single-app layouts: root, `public/` (Vite/CRA), `src/`
 * (Angular default), `static/` (SvelteKit/Hugo), `app/` + `src/app/` (Next.js).
 */
const FAVICON_CANDIDATES = [
  'favicon.ico',
  'public/favicon.ico',
  'public/favicon.svg',
  'public/favicon.png',
  'src/favicon.ico',
  'static/favicon.ico',
  'app/favicon.ico',
  'src/app/favicon.ico',
  'assets/favicon.ico',
] as const;

/** Per-app-dir favicon locations probed during the Nx `apps/*` fallback scan. */
const NX_APP_FAVICONS = ['public/favicon.ico', 'public/favicon.svg', 'src/favicon.ico'] as const;

/**
 * Repo-relative path of the project's favicon, or null when none is found. Read
 * straight off disk so it always reflects the repo's current state. Checks the
 * common single-app locations first, then falls back to a one-level scan of an
 * Nx-style `apps/*` directory (e.g. `apps/web/public/favicon.ico`). Never throws.
 */
export function findFavicon(absPath: string): string | null {
  for (const rel of FAVICON_CANDIDATES) {
    if (existsSync(join(absPath, rel))) {
      return rel;
    }
  }
  for (const app of safeReaddir(join(absPath, 'apps'))) {
    if (!app.isDirectory()) {
      continue;
    }
    for (const rel of NX_APP_FAVICONS) {
      const candidate = join('apps', app.name, rel);
      if (existsSync(join(absPath, candidate))) {
        return candidate;
      }
    }
  }
  return null;
}

/** Content-Type for a favicon, inferred from its extension. */
export function faviconContentType(relPath: string): string {
  switch (extname(relPath).toLowerCase()) {
    case '.ico':
      return 'image/x-icon';
    case '.svg':
      return 'image/svg+xml';
    case '.png':
      return 'image/png';
    default:
      return 'application/octet-stream';
  }
}

function safeReaddir(dir: string) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Lockfile → package manager. First match wins. */
const LOCKFILES: ReadonlyArray<readonly [file: string, pm: string]> = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['bun.lockb', 'bun'],
  ['package-lock.json', 'npm'],
];

/** Dependency name fragment → framework label surfaced in the sidebar. */
const FRAMEWORK_HINTS: ReadonlyArray<readonly [dep: string, label: string]> = [
  ['@angular/core', 'Angular'],
  ['@nestjs/core', 'NestJS'],
  ['next', 'Next.js'],
  ['react', 'React'],
  ['vue', 'Vue'],
  ['svelte', 'Svelte'],
  ['express', 'Express'],
  ['typeorm', 'TypeORM'],
];

function readJson(path: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Best-effort static detection of a project's tooling, read straight off disk.
 * Never throws — anything it can't determine is simply left undefined.
 */
export function detectProject(absPath: string): ProjectDetected {
  const detected: ProjectDetected = {};

  const pm = LOCKFILES.find(([file]) => existsSync(join(absPath, file)))?.[1];
  if (pm) {
    detected.packageManager = pm;
  }

  const isNx = existsSync(join(absPath, 'nx.json'));
  if (isNx) {
    detected.isNx = true;
  }

  const pkg = readJson(join(absPath, 'package.json'));
  if (pkg) {
    const deps = {
      ...((pkg['dependencies'] as Record<string, string> | undefined) ?? {}),
      ...((pkg['devDependencies'] as Record<string, string> | undefined) ?? {}),
    };
    const frameworks = FRAMEWORK_HINTS.filter(([dep]) => dep in deps).map(([, label]) => label);
    if (frameworks.length > 0) {
      detected.frameworks = frameworks;
    }

    const scripts = (pkg['scripts'] as Record<string, string> | undefined) ?? {};
    const runner = pm ?? 'npm';
    const script = (name: string): string | undefined =>
      name in scripts ? `${runner} run ${name}` : undefined;
    detected.testCmd = isNx ? 'nx run-many -t test' : script('test');
    detected.buildCmd = isNx ? 'nx run-many -t build' : script('build');
    detected.lintCmd = isNx ? 'nx run-many -t lint' : script('lint');

    // Best-effort guess of the dev-server command, used to prefill the preview
    // config. Nx workspaces serve a specific project, which we can't guess here,
    // so only fill it for single-app repos with an obvious script.
    if (!isNx) {
      detected.devCmd = script('dev') ?? script('start') ?? script('serve');
    }
  }

  return detected;
}
