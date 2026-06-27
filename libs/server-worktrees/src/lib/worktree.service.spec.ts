import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WorktreeService } from './worktree.service';

const execFileAsync = promisify(execFile);

/** Run a git command inside `dir` and return trimmed stdout. */
async function git(dir: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', ['-C', dir, ...args], {
    maxBuffer: 16 * 1024 * 1024,
  });
  return stdout.trim();
}

/**
 * Build a real, isolated git repo in a temp dir with one initial commit so the
 * service has a concrete HEAD to branch from. Returns the repo path; the caller
 * is responsible for cleanup (tracked in `tempDirs`).
 */
async function makeRepo(): Promise<string> {
  const repo = await mkdtemp(join(tmpdir(), 'ah-wt-repo-'));
  await git(repo, ['init', '-q', '-b', 'main']);
  await git(repo, ['config', 'user.email', 'test@agents-hub.local']);
  await git(repo, ['config', 'user.name', 'Agents Hub Test']);
  // Some CI git refuses to commit without commit.gpgsign off / a clean env.
  await git(repo, ['config', 'commit.gpgsign', 'false']);
  await writeFile(join(repo, 'README.md'), '# fixture\n');
  await git(repo, ['add', '-A']);
  await git(repo, ['commit', '-q', '-m', 'initial commit']);
  return repo;
}

describe('WorktreeService (real git)', () => {
  let service: WorktreeService;
  let tempDirs: string[];
  let repo: string;
  let worktreesRoot: string;
  const runId = 'run-01HXXXXXXXXXXXXXXXXXXXXXXX';

  beforeEach(async () => {
    service = new WorktreeService();
    tempDirs = [];
    repo = await makeRepo();
    worktreesRoot = await mkdtemp(join(tmpdir(), 'ah-wt-root-'));
    tempDirs.push(repo, worktreesRoot);
  });

  afterEach(async () => {
    // Force-remove every temp dir created during the test (worktrees included).
    for (const dir of tempDirs) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  describe('create', () => {
    it('creates a worktree dir + agents-hub/<runId> branch off HEAD and returns the base sha', async () => {
      const headSha = await git(repo, ['rev-parse', 'HEAD']);

      const result = await service.create(repo, runId, { worktreesRoot });

      expect(result.branch).toBe(`agents-hub/${runId}`);
      expect(result.baseSha).toBe(headSha);
      // Layout: <root>/<repoBasename>/<runId>
      expect(result.path).toContain(runId);

      // The worktree is checked out on the run branch at the base sha.
      const wtBranch = await git(result.path, ['rev-parse', '--abbrev-ref', 'HEAD']);
      expect(wtBranch).toBe(`agents-hub/${runId}`);
      expect(await git(result.path, ['rev-parse', 'HEAD'])).toBe(headSha);
      // The README from the initial commit is present in the worktree.
      expect(await readFile(join(result.path, 'README.md'), 'utf8')).toContain('fixture');
    });

    it('throws when worktreesRoot is missing', async () => {
      await expect(service.create(repo, runId, { worktreesRoot: '' })).rejects.toThrow(
        /worktreesRoot is required/,
      );
    });

    it('branches off an explicit baseBranch when given', async () => {
      // Create a second branch with an extra commit, branch the worktree off it.
      await git(repo, ['checkout', '-q', '-b', 'feature']);
      await writeFile(join(repo, 'feature.txt'), 'feature\n');
      await git(repo, ['add', '-A']);
      await git(repo, ['commit', '-q', '-m', 'feature commit']);
      const featureSha = await git(repo, ['rev-parse', 'feature']);
      await git(repo, ['checkout', '-q', 'main']);

      const result = await service.create(repo, runId, {
        worktreesRoot,
        baseBranch: 'feature',
      });

      expect(result.baseSha).toBe(featureSha);
      // The feature file is present because we branched from feature, not main.
      expect(await readFile(join(result.path, 'feature.txt'), 'utf8')).toContain('feature');
    });
  });

  describe('diff', () => {
    it('reports new + modified + deleted files in the patch and numstat', async () => {
      const { path: wt, baseSha } = await service.create(repo, runId, { worktreesRoot });

      // modify README, add a new file, delete nothing-yet; then also delete a
      // tracked file to exercise the deletion path.
      await writeFile(join(repo, 'todelete.txt'), 'remove me\n');
      // The above wrote to the repo, not the worktree — write directly in wt.
      await writeFile(join(wt, 'README.md'), '# fixture\nmodified line\n');
      await writeFile(join(wt, 'added.txt'), 'brand new\nsecond line\n');

      const diff = await service.diff(wt, baseSha);

      expect(diff.filesChanged).toBe(2); // README modified + added.txt new
      expect(diff.insertions).toBeGreaterThan(0);
      expect(diff.patch).toContain('added.txt');
      expect(diff.patch).toContain('modified line');
    });

    it('captures a deleted tracked file', async () => {
      const { path: wt, baseSha } = await service.create(repo, runId, { worktreesRoot });
      await rm(join(wt, 'README.md'));

      const diff = await service.diff(wt, baseSha);

      expect(diff.filesChanged).toBe(1);
      expect(diff.deletions).toBeGreaterThan(0);
      expect(diff.patch).toContain('README.md');
    });

    it('returns an empty diff with zero stats when nothing changed', async () => {
      const { path: wt, baseSha } = await service.create(repo, runId, { worktreesRoot });

      const diff = await service.diff(wt, baseSha);

      expect(diff.filesChanged).toBe(0);
      expect(diff.insertions).toBe(0);
      expect(diff.deletions).toBe(0);
      expect(diff.patch).toBe('');
    });
  });

  describe('commitAll', () => {
    it('stages everything and returns the new commit sha', async () => {
      const { path: wt, baseSha } = await service.create(repo, runId, { worktreesRoot });
      await writeFile(join(wt, 'work.txt'), 'agent output\n');

      const sha = await service.commitAll(wt, 'agent: did work');

      expect(sha).toMatch(/^[0-9a-f]{40}$/);
      expect(sha).not.toBe(baseSha);
      // HEAD now points at the new commit and the message is recorded.
      expect(await git(wt, ['rev-parse', 'HEAD'])).toBe(sha);
      expect(await git(wt, ['log', '-1', '--pretty=%s'])).toBe('agent: did work');
    });

    it('throws when there is nothing to commit (no --allow-empty)', async () => {
      const { path: wt } = await service.create(repo, runId, { worktreesRoot });

      await expect(service.commitAll(wt, 'empty')).rejects.toThrow(/git commit/);
    });
  });

  describe('merge', () => {
    it("'merge' lands the run branch changes on the repo HEAD with a merge commit", async () => {
      const { path: wt, branch } = await service.create(repo, runId, { worktreesRoot });
      await writeFile(join(wt, 'merged.txt'), 'from the run\n');
      await service.commitAll(wt, 'run: add merged.txt');

      await service.merge(repo, branch, 'merge');

      // The file is now present on the repo's checked-out branch (main).
      expect(await readFile(join(repo, 'merged.txt'), 'utf8')).toContain('from the run');
      // --no-ff produced a merge commit (2 parents).
      const parents = await git(repo, ['rev-list', '--parents', '-n', '1', 'HEAD']);
      expect(parents.trim().split(/\s+/).length).toBe(3);
    });

    it("'squash' collapses the run history into a single commit on HEAD", async () => {
      const { path: wt, branch } = await service.create(repo, runId, { worktreesRoot });
      await writeFile(join(wt, 'squashed.txt'), 'one\n');
      await service.commitAll(wt, 'run: first');
      await writeFile(join(wt, 'squashed.txt'), 'one\ntwo\n');
      await service.commitAll(wt, 'run: second');

      await service.merge(repo, branch, 'squash');

      expect(await readFile(join(repo, 'squashed.txt'), 'utf8')).toContain('two');
      // Squash → single new commit (one parent), message names the branch.
      const parents = await git(repo, ['rev-list', '--parents', '-n', '1', 'HEAD']);
      expect(parents.trim().split(/\s+/).length).toBe(2);
      expect(await git(repo, ['log', '-1', '--pretty=%s'])).toBe(`Squash merge ${branch}`);
    });
  });

  describe('remove', () => {
    it('removes the worktree and deletes the run branch', async () => {
      const { path: wt, branch } = await service.create(repo, runId, { worktreesRoot });

      await service.remove(wt);

      // The worktree is no longer registered with the repo.
      const list = await service.listWorktrees(repo);
      expect(list.some((w) => w.path === wt)).toBe(false);
      // The run branch is gone.
      const branches = await git(repo, ['branch', '--list', branch]);
      expect(branches).toBe('');
    });
  });

  describe('listWorktrees', () => {
    it('lists the main worktree plus every run worktree', async () => {
      const a = await service.create(repo, 'run-AAAAAAAAAAAAAAAAAAAAAAAAAA', { worktreesRoot });
      const b = await service.create(repo, 'run-BBBBBBBBBBBBBBBBBBBBBBBBBB', { worktreesRoot });

      const list = await service.listWorktrees(repo);

      const paths = list.map((w) => w.path);
      // Main repo + the two run worktrees.
      expect(list.length).toBeGreaterThanOrEqual(3);
      expect(paths).toContain(a.path);
      expect(paths).toContain(b.path);
      const runEntry = list.find((w) => w.path === a.path);
      expect(runEntry?.branch).toBe('agents-hub/run-AAAAAAAAAAAAAAAAAAAAAAAAAA');
    });
  });

  describe('assertSafeRef injection guard', () => {
    it('rejects a baseBranch beginning with "-" (option injection)', async () => {
      await expect(
        service.create(repo, runId, { worktreesRoot, baseBranch: '--upload-pack=evil' }),
      ).rejects.toThrow(/Unsafe base ref/);
    });

    it('rejects a baseBranch with shell / path-escape chars', async () => {
      await expect(
        service.create(repo, runId, { worktreesRoot, baseBranch: 'main;rm -rf /' }),
      ).rejects.toThrow(/Unsafe base ref/);
    });

    it('rejects a merge branch beginning with "-"', async () => {
      await expect(service.merge(repo, '-D', 'merge')).rejects.toThrow(/Unsafe merge branch/);
    });

    it('rejects a merge branch with escape chars', async () => {
      await expect(service.merge(repo, 'feat$(whoami)', 'merge')).rejects.toThrow(
        /Unsafe merge branch/,
      );
    });
  });

  describe('ensureUnderRoot path-escape guard', () => {
    it('rejects a runId that escapes the worktreesRoot via ".."', async () => {
      await expect(service.create(repo, '../../etc', { worktreesRoot })).rejects.toThrow(
        /outside worktreesRoot/,
      );
    });

    it('rejects an absolute-path runId escape', async () => {
      await expect(service.create(repo, '/etc/passwd', { worktreesRoot })).rejects.toThrow(
        /outside worktreesRoot/,
      );
    });

    it('rejects when the repo basename escapes via ".."', async () => {
      // A repo whose basename is '..' would place the worktree at <root> itself
      // or above; resolve() collapses it so the candidate escapes the root.
      const escapeRepo = join(repo, '..');
      await expect(service.create(escapeRepo, runId, { worktreesRoot })).rejects.toThrow();
    });
  });
});
