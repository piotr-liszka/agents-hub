import { BadRequestException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// `runTestCommand` shells out via promisify(execFile). We mock node:child_process
// so the gate's test-command path is deterministic and never spawns a process.
const execFileMock = vi.fn();
vi.mock('node:child_process', () => ({
  execFile: (...args: unknown[]) => execFileMock(...args),
}));

// promisify(execFile) calls execFile(cmd, args, opts, cb). Our mock resolves or
// rejects the promisified form by invoking the trailing callback.
function setExecResult(
  impl: (
    cmd: string,
    args: string[],
    opts: unknown,
  ) =>
    | { stdout: string; stderr: string }
    | { error: { code?: number; killed?: boolean; stdout?: string; stderr?: string } },
): void {
  execFileMock.mockImplementation(
    (cmd: string, args: string[], opts: unknown, cb: (e: unknown, r?: unknown) => void) => {
      const out = impl(cmd, args, opts);
      if ('error' in out) {
        cb(out.error);
      } else {
        cb(null, { stdout: out.stdout, stderr: out.stderr });
      }
    },
  );
}

import { MergeGateService } from './merge-gate.service';
import { __testing } from './merge-gate.service';

describe('MergeGateService', () => {
  let runs: { findOne: ReturnType<typeof vi.fn> };
  let projects: { findOne: ReturnType<typeof vi.fn> };
  let worktrees: { diff: ReturnType<typeof vi.fn> };
  let support: { requireSettings: ReturnType<typeof vi.fn> };
  let service: MergeGateService;

  beforeEach(() => {
    runs = { findOne: vi.fn() };
    projects = { findOne: vi.fn() };
    worktrees = { diff: vi.fn() };
    support = { requireSettings: vi.fn() };
    service = new MergeGateService(
      runs as never,
      projects as never,
      worktrees as never,
      support as never,
    );
  });

  afterEach(() => {
    execFileMock.mockReset();
  });

  const run = {
    id: 'r1',
    projectId: 'p1',
    isolation: { worktreePath: '/wt', baseSha: 'base', branch: 'b' },
  };

  function diff(
    over: Partial<{ patch: string; filesChanged: number; insertions: number; deletions: number }>,
  ) {
    return { patch: '', filesChanged: 0, insertions: 0, deletions: 0, ...over };
  }

  function settings(gate: Record<string, unknown>) {
    return { mergeGate: gate };
  }

  // --- globToRegExp table --------------------------------------------------

  describe('globToRegExp', () => {
    const { globToRegExp } = __testing;
    const cases: Array<[glob: string, path: string, matches: boolean]> = [
      // ** crosses slashes
      ['**/package-lock.json', 'a/b/package-lock.json', true],
      ['**/package-lock.json', 'package-lock.json', true], // **/ also matches top-level
      ['src/**', 'src/a/b.ts', true],
      ['src/**', 'src', false], // ** consumes the slash; bare "src" not matched
      // single * stays within a path segment
      ['*.env', '.env', true],
      ['*.env', 'config/.env', false], // * does not cross '/'
      ['src/*.ts', 'src/a.ts', true],
      ['src/*.ts', 'src/a/b.ts', false],
      // ? matches exactly one non-slash char
      ['file?.ts', 'file1.ts', true],
      ['file?.ts', 'file.ts', false],
      ['a?b', 'a/b', false],
      // literal
      ['Dockerfile', 'Dockerfile', true],
      ['Dockerfile', 'sub/Dockerfile', false],
      // dots are escaped, not wildcard
      ['a.b', 'aXb', false],
      // the `**.env` case: ** then literal `.env` (no slash consumed since next
      // char is '.', not '/') → matches any path ending in `.env`.
      ['**.env', '.env', true],
      ['**.env', 'config/prod.env', true],
      ['**.env', 'config/env', false],
    ];

    it.each(cases)('glob %s vs %s → %s', (glob, path, matches) => {
      expect(globToRegExp(glob).test(path)).toBe(matches);
    });
  });

  // --- changedPathsFromPatch (via evaluateGate's deny-glob matching) --------

  describe('changedPathsFromPatch', () => {
    const { changedPathsFromPatch } = __testing;

    it('reads +++ b/<path> post-image for adds/modifies', () => {
      const patch = ['--- a/foo.ts', '+++ b/foo.ts', '@@'].join('\n');
      expect(changedPathsFromPatch(patch)).toEqual(['foo.ts']);
    });

    it('uses the --- a/<path> pre-image for deletes (+++ /dev/null skipped)', () => {
      const patch = ['--- a/gone.ts', '+++ /dev/null'].join('\n');
      expect(changedPathsFromPatch(patch)).toEqual(['gone.ts']);
    });

    it('handles adds where the pre-image is /dev/null', () => {
      const patch = ['--- /dev/null', '+++ b/new.ts'].join('\n');
      expect(changedPathsFromPatch(patch)).toEqual(['new.ts']);
    });

    it('captures both sides of a rename', () => {
      const patch = ['--- a/old.ts', '+++ b/new.ts'].join('\n');
      expect(changedPathsFromPatch(patch).sort()).toEqual(['new.ts', 'old.ts']);
    });

    it('dedups repeated paths and ignores non-header lines', () => {
      const patch = ['+++ b/x.ts', 'context', '+added', '+++ b/x.ts'].join('\n');
      expect(changedPathsFromPatch(patch)).toEqual(['x.ts']);
    });
  });

  // --- evaluateGate: guards ------------------------------------------------

  it('throws BadRequest when the run is missing', async () => {
    runs.findOne.mockResolvedValue(null);
    await expect(service.evaluateGate('nope')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('throws BadRequest when the run has no isolation worktree', async () => {
    runs.findOne.mockResolvedValue({ ...run, isolation: null });
    await expect(service.evaluateGate('r1')).rejects.toBeInstanceOf(BadRequestException);
  });

  // --- evaluateGate: deny globs --------------------------------------------

  it('fails with a reason when a changed file matches a deny glob', async () => {
    runs.findOne.mockResolvedValue(run);
    support.requireSettings.mockResolvedValue(
      settings({ runTests: false, denyGlobs: ['**/*.lock'] }),
    );
    worktrees.diff.mockResolvedValue(diff({ patch: '+++ b/yarn.lock' }));

    const res = await service.evaluateGate('r1');
    expect(res.passed).toBe(false);
    expect(res.reasons[0]).toContain('deny glob');
    expect(res.reasons[0]).toContain('yarn.lock');
  });

  it('matches a deny glob against the basename as well as the full path', async () => {
    runs.findOne.mockResolvedValue(run);
    // Glob has no path component; only the basename can match.
    support.requireSettings.mockResolvedValue(settings({ runTests: false, denyGlobs: ['.env'] }));
    worktrees.diff.mockResolvedValue(diff({ patch: '+++ b/config/.env' }));

    const res = await service.evaluateGate('r1');
    expect(res.passed).toBe(false);
    expect(res.reasons[0]).toContain('.env');
  });

  it('passes when no rule fires', async () => {
    runs.findOne.mockResolvedValue(run);
    support.requireSettings.mockResolvedValue(
      settings({ runTests: false, denyGlobs: ['**/*.lock'] }),
    );
    worktrees.diff.mockResolvedValue(
      diff({ patch: '+++ b/src/app.ts', filesChanged: 1, insertions: 3 }),
    );

    const res = await service.evaluateGate('r1');
    expect(res).toEqual({ passed: true, reasons: [], testOutput: undefined });
  });

  // --- evaluateGate: size caps ---------------------------------------------

  it('fails when maxFiles is exceeded', async () => {
    runs.findOne.mockResolvedValue(run);
    support.requireSettings.mockResolvedValue(
      settings({ runTests: false, denyGlobs: [], maxFiles: 2 }),
    );
    worktrees.diff.mockResolvedValue(diff({ filesChanged: 5 }));

    const res = await service.evaluateGate('r1');
    expect(res.passed).toBe(false);
    expect(res.reasons[0]).toContain('too many files changed: 5 > 2');
  });

  it('fails when maxInsertions is exceeded', async () => {
    runs.findOne.mockResolvedValue(run);
    support.requireSettings.mockResolvedValue(
      settings({ runTests: false, denyGlobs: [], maxInsertions: 10 }),
    );
    worktrees.diff.mockResolvedValue(diff({ insertions: 99 }));

    const res = await service.evaluateGate('r1');
    expect(res.passed).toBe(false);
    expect(res.reasons[0]).toContain('too many insertions: 99 > 10');
  });

  it('does not apply caps when they are null/absent', async () => {
    runs.findOne.mockResolvedValue(run);
    support.requireSettings.mockResolvedValue(settings({ runTests: false, denyGlobs: [] }));
    worktrees.diff.mockResolvedValue(diff({ filesChanged: 999, insertions: 999 }));

    const res = await service.evaluateGate('r1');
    expect(res.passed).toBe(true);
  });

  // --- evaluateGate: runTests ----------------------------------------------

  it('runs the explicit gate testCommand and passes on exit 0', async () => {
    runs.findOne.mockResolvedValue(run);
    support.requireSettings.mockResolvedValue(
      settings({ runTests: true, denyGlobs: [], testCommand: 'npm test' }),
    );
    worktrees.diff.mockResolvedValue(diff({}));
    setExecResult(() => ({ stdout: 'ok\n', stderr: '' }));

    const res = await service.evaluateGate('r1');
    expect(res.passed).toBe(true);
    expect(res.testOutput).toBe('ok\n');
    // Explicit gate command takes precedence over any detected project cmd.
    const [cmd, args] = execFileMock.mock.calls[0];
    expect(cmd).toBe('bash');
    expect(args).toEqual(['-lc', 'npm test']);
  });

  it("falls back to the project's detected testCmd when no explicit command", async () => {
    runs.findOne.mockResolvedValue(run);
    support.requireSettings.mockResolvedValue(settings({ runTests: true, denyGlobs: [] }));
    projects.findOne.mockResolvedValue({ id: 'p1', detected: { testCmd: 'pnpm test' } });
    worktrees.diff.mockResolvedValue(diff({}));
    setExecResult(() => ({ stdout: '', stderr: 'pass' }));

    const res = await service.evaluateGate('r1');
    expect(res.passed).toBe(true);
    expect(execFileMock.mock.calls[0][1]).toEqual(['-lc', 'pnpm test']);
  });

  it('fails when runTests is on but no command is configured or detected', async () => {
    runs.findOne.mockResolvedValue(run);
    support.requireSettings.mockResolvedValue(settings({ runTests: true, denyGlobs: [] }));
    projects.findOne.mockResolvedValue({ id: 'p1', detected: {} });
    worktrees.diff.mockResolvedValue(diff({}));

    const res = await service.evaluateGate('r1');
    expect(res.passed).toBe(false);
    expect(res.reasons[0]).toContain('no testCommand or detected test cmd');
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it('fails with the exit code and captures output when the test command exits non-zero', async () => {
    runs.findOne.mockResolvedValue(run);
    support.requireSettings.mockResolvedValue(
      settings({ runTests: true, denyGlobs: [], testCommand: 'false' }),
    );
    worktrees.diff.mockResolvedValue(diff({}));
    setExecResult(() => ({ error: { code: 2, stdout: 'boom-out', stderr: 'boom-err' } }));

    const res = await service.evaluateGate('r1');
    expect(res.passed).toBe(false);
    expect(res.reasons[0]).toContain('test command failed (exit 2)');
    expect(res.testOutput).toBe('boom-outboom-err');
  });

  it('treats a timeout (killed, no numeric code) as a failure with a marker', async () => {
    runs.findOne.mockResolvedValue(run);
    support.requireSettings.mockResolvedValue(
      settings({ runTests: true, denyGlobs: [], testCommand: 'sleep 999' }),
    );
    worktrees.diff.mockResolvedValue(diff({}));
    setExecResult(() => ({ error: { killed: true, stdout: 'partial', stderr: '' } }));

    const res = await service.evaluateGate('r1');
    expect(res.passed).toBe(false);
    expect(res.reasons[0]).toContain('test command failed (exit 1)');
    expect(res.testOutput).toContain('timed out');
  });

  it('tails very long test output, prefixing a truncation marker', async () => {
    const big = 'x'.repeat(3000);
    runs.findOne.mockResolvedValue(run);
    support.requireSettings.mockResolvedValue(
      settings({ runTests: true, denyGlobs: [], testCommand: 'noisy' }),
    );
    worktrees.diff.mockResolvedValue(diff({}));
    setExecResult(() => ({ stdout: big, stderr: '' }));

    const res = await service.evaluateGate('r1');
    expect(res.passed).toBe(true);
    expect(res.testOutput?.startsWith('…[truncated]')).toBe(true);
    // 2048-byte tail + the marker line.
    expect(res.testOutput?.length).toBeLessThan(big.length);
  });

  it('onModuleDestroy is a no-op that does not throw', () => {
    expect(() => service.onModuleDestroy()).not.toThrow();
  });
});
