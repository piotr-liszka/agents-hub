import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { WsAdapter } from '@nestjs/platform-ws';
import request from 'supertest';
import { vi } from 'vitest';
import type { AgentEvent, RunResult } from '@agents-hub/shared';
import {
  AgentBackend,
  PermissionProfile,
  Project,
  Settings,
  GUEST_SETTINGS_ID,
  DEFAULT_MERGE_GATE,
} from '@agents-hub/server-database';
import { AdapterRegistry, ProcessManager } from '@agents-hub/server-runtime';
import { WorktreeService } from '@agents-hub/server-worktrees';
import { AppModule } from '../../apps/api/src/app/app.module';
import { startTestDb, type TestDb } from './setup';

/**
 * A scriptable fake {@link ProcessManager}. `start()` replays a canned
 * {@link AgentEvent} stream through `onEvent` (run_started → assistant_message →
 * run_result success) and resolves `{ runId, result }` so a launched run reaches
 * a terminal state WITHOUT spawning a real CLI. The default result is a success;
 * tests can override `nextResult` / `nextEvents` to exercise other branches.
 */
export class FakeProcessManager {
  /** Events replayed on the next `start()`. Defaults to a success stream. */
  nextEvents?: (runId: string) => AgentEvent[];
  /** Result resolved by the next `start()`. Defaults to a success result. */
  nextResult?: (runId: string) => RunResult;
  readonly cancel = vi.fn();

  async start(
    _adapter: unknown,
    req: { runId: string },
    onEvent: (e: AgentEvent) => void,
  ): Promise<{ runId: string; result: RunResult }> {
    const runId = req.runId;
    const events = this.nextEvents ? this.nextEvents(runId) : defaultSuccessStream(runId);
    for (const e of events) {
      onEvent(e);
    }
    const result = this.nextResult
      ? this.nextResult(runId)
      : { runId, status: 'success' as const, isError: false, finalText: 'All done.' };
    return { runId, result };
  }
}

/** Canned success stream: run_started → assistant_message → run_result. */
export function defaultSuccessStream(runId: string): AgentEvent[] {
  const base = { runId, cli: 'claude' as const, ts: Date.now() };
  return [
    { ...base, kind: 'run_started', seq: 0, sessionId: 'sess-1' },
    { ...base, kind: 'assistant_message', seq: 1, text: 'Working on it.' },
    {
      ...base,
      kind: 'run_result',
      seq: 2,
      status: 'success',
      isError: false,
      finalText: 'All done.',
      costUsd: 0.01,
    },
  ] as AgentEvent[];
}

/**
 * A fake {@link WorktreeService} that never touches real git. `create` returns
 * a synthetic worktree; `diff` returns `filesChanged` driven by `diffFiles`
 * (0 → run settles `succeeded`, >0 → `awaiting_review`). `merge`/`remove` are
 * spies so the approve flow can be asserted without a real repo.
 */
export class FakeWorktreeService {
  /** Number of changed files reported by the next `diff()` call. */
  diffFiles = 0;
  readonly create = vi.fn(async (repoPath: string, runId: string) => ({
    path: `/tmp/fake-worktrees/${runId}`,
    branch: `agents-hub/${runId}`,
    baseSha: 'a'.repeat(40),
  }));
  readonly diff = vi.fn(async () => ({
    patch: this.diffFiles > 0 ? 'diff --git a/x b/x\n+change\n' : '',
    filesChanged: this.diffFiles,
    insertions: this.diffFiles,
    deletions: 0,
  }));
  readonly commitAll = vi.fn(async () => 'b'.repeat(40));
  readonly merge = vi.fn(async () => undefined);
  readonly remove = vi.fn(async () => undefined);
  readonly listWorktrees = vi.fn(async () => []);
}

export interface TestApp {
  app: INestApplication;
  db: TestDb;
  processes: FakeProcessManager;
  worktrees: FakeWorktreeService;
}

/**
 * Opens a throwaway SQLite database, points the app env at it, then builds
 * the real {@link AppModule} with {@link ProcessManager}, {@link AdapterRegistry}
 * and {@link WorktreeService} overridden so no CLI is spawned and no real git
 * runs. The global ValidationPipe, {@link HttpExceptionFilter} and the
 * correlation-id middleware are wired exactly as `main.ts` does so the filter +
 * middleware are exercised end-to-end.
 */
export async function createTestApp(): Promise<TestApp> {
  // Loopback default — GuestAuthGuard reads process.env directly and must be
  // open (no token) for the suite.
  delete process.env.LOCAL_ACCESS_TOKEN;

  const db = await startTestDb();

  // The app's TypeOrmModule factory reads DATABASE_PATH off process.env; point
  // it at the throwaway SQLite file BEFORE the module is created so the app's
  // own connection shares the schema/data that `startTestDb` just created.
  process.env.DATABASE_PATH = db.path;

  const processes = new FakeProcessManager();
  const worktrees = new FakeWorktreeService();
  // AdapterRegistry.getAdapter is called before ProcessManager.start; a stub is
  // enough because the faked ProcessManager never touches the adapter.
  const adapterRegistry = { getAdapter: () => ({}), has: () => true, kinds: () => [] };

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ProcessManager)
    .useValue(processes)
    .overrideProvider(WorktreeService)
    .useValue(worktrees)
    .overrideProvider(AdapterRegistry)
    .useValue(adapterRegistry)
    .compile();

  const app = moduleRef.createNestApplication();
  app.setGlobalPrefix('api');
  // Mirror main.ts: the realtime gateway uses the raw `ws` platform. Without
  // this, Nest tries to load the default socket.io adapter and exits.
  app.useWebSocketAdapter(new WsAdapter(app));
  // Mirror main.ts exactly: the ONLY pipe wired imperatively. The
  // HttpExceptionFilter (APP_FILTER) and CorrelationIdMiddleware (AppModule's
  // `configure()`) come from the real AppModule, so both are exercised here.
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  await app.init();

  return { app, db, processes, worktrees };
}

/** Seed the singleton guest Settings row (required by settings + runs). */
export async function seedGuestSettings(
  db: TestDb,
  over: Partial<Settings> = {},
): Promise<Settings> {
  const repo = db.ds.getRepository(Settings);
  const settings = repo.create({
    id: GUEST_SETTINGS_ID,
    worktreesRoot: '/tmp/ah-test/worktrees',
    runsRoot: '/tmp/ah-test/runs',
    projectRoots: [],
    defaultPermissionProfile: 'safe-edit',
    concurrencyLimit: 3,
    theme: 'system',
    maxWallClockSec: 1800,
    maxCostUsd: 5,
    mergeGate: DEFAULT_MERGE_GATE,
    isolationMode: 'worktree',
    ...over,
  });
  return repo.save(settings);
}

/** Seed a Project through the repository (so BaseEntity.assignId fires). */
export async function seedProject(db: TestDb, over: Partial<Project> = {}): Promise<Project> {
  const repo = db.ds.getRepository(Project);
  const project = repo.create({
    name: 'demo',
    absPath: `/tmp/ah-test/repos/demo-${Math.random().toString(36).slice(2)}`,
    defaultBranch: 'main',
    tags: [],
    detected: {},
    enabled: true,
    ...over,
  });
  return repo.save(project);
}

/** Seed an AgentBackend through the repository. */
export async function seedBackend(
  db: TestDb,
  over: Partial<AgentBackend> = {},
): Promise<AgentBackend> {
  const repo = db.ds.getRepository(AgentBackend);
  const backend = repo.create({
    kind: 'claude',
    label: 'Claude',
    binPath: '/usr/bin/claude',
    defaultModel: null,
    enabled: true,
    extraArgs: [],
    capabilities: null,
    concurrencyLimit: 5,
    ...over,
  });
  return repo.save(backend);
}

/** Seed a PermissionProfile through the repository. */
export async function seedPermissionProfile(
  db: TestDb,
  over: Partial<PermissionProfile> = {},
): Promise<PermissionProfile> {
  const repo = db.ds.getRepository(PermissionProfile);
  const profile = repo.create({
    name: 'safe-edit',
    label: 'Safe Edit',
    permissionMode: 'default',
    allowEdits: true,
    allowTools: [],
    denyTools: [],
    description: null,
    ...over,
  });
  return repo.save(profile);
}

/**
 * Poll `GET /api/runs/:id` until the run reaches a terminal status (the launch
 * path is fire-and-forget so the POST returns `queued`). Returns the final body.
 */
export async function pollRunTerminal(
  app: INestApplication,
  id: string,
  attempts = 60,
): Promise<Record<string, unknown>> {
  const terminal = new Set(['succeeded', 'awaiting_review', 'failed', 'cancelled', 'rejected']);
  for (let i = 0; i < attempts; i++) {
    const res = await request(app.getHttpServer()).get(`/api/runs/${id}`);
    if (res.status === 200 && terminal.has(res.body.status)) {
      return res.body;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Run ${id} did not reach a terminal status in time`);
}
