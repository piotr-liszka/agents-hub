import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { basename, resolve, sep } from 'node:path';
import { Injectable } from '@nestjs/common';

const execFileAsync = promisify(execFile);

/** Result of creating a worktree for a run. */
export interface CreateWorktreeResult {
  /** Absolute path to the new worktree directory. */
  path: string;
  /** Branch created for the run (agents-hub/<runId>). */
  branch: string;
  /** SHA the worktree branched from (repo HEAD or baseBranch). */
  baseSha: string;
}

/** Options for {@link WorktreeService.create}. */
export interface CreateWorktreeOptions {
  /** Base ref to branch from; defaults to the repo's current HEAD. */
  baseBranch?: string;
  /** Root directory under which all worktrees are created. Required. */
  worktreesRoot: string;
}

/** Diff stats + patch for a worktree relative to its base SHA. */
export interface WorktreeDiff {
  /** Unified diff patch including new + modified + deleted files. */
  patch: string;
  filesChanged: number;
  insertions: number;
  deletions: number;
}

/** One entry from `git worktree list --porcelain`. */
export interface WorktreeInfo {
  path: string;
  head: string;
  branch?: string;
}

/** How to integrate a run branch back into the repo's current branch. */
export type MergeStrategy = 'merge' | 'squash';

/** Prefix for branches this service creates. */
const BRANCH_PREFIX = 'agents-hub/';

/**
 * Conservative allow-list for git refs/branches that flow positionally into
 * `git` argv. We already use `execFile` (no shell), so this is defense in depth
 * against option injection: a value beginning with `-` would otherwise be
 * parsed as a flag by the git subcommand. Permits the chars valid in the refs
 * we produce/consume (alnum, `.`, `_`, `/`, `-`) and rejects anything else.
 */
const SAFE_REF = /^[A-Za-z0-9._/-]+$/;

/** Validate a user-derived ref/branch before it flows into `git` argv. */
function assertSafeRef(value: string, label: string): void {
  if (!value || value.startsWith('-') || !SAFE_REF.test(value)) {
    throw new Error(`Unsafe ${label}: ${JSON.stringify(value)}`);
  }
}

/**
 * Manages git worktrees for agent runs using the raw `git` CLI (no new deps).
 *
 * Plain class decorated with `@Injectable()` so the api can DI it, but it has
 * no constructor dependencies and works standalone (`new WorktreeService()`).
 */
@Injectable()
export class WorktreeService {
  /**
   * Create an isolated worktree + branch for a run.
   *
   * Runs: `git -C <repo> worktree add <root>/<repoBasename>/<runId>
   *        -b agents-hub/<runId> <baseBranch||HEAD>`
   */
  async create(
    repoPath: string,
    runId: string,
    opts: CreateWorktreeOptions,
  ): Promise<CreateWorktreeResult> {
    if (!opts?.worktreesRoot) {
      throw new Error('worktreesRoot is required');
    }
    const repo = resolve(repoPath);
    const root = resolve(opts.worktreesRoot);
    const repoName = basename(repo);
    // Layout: <root>/<repoBasename>/<runId>
    const worktreePath = this.ensureUnderRoot(root, repoName, runId);
    const branch = `${BRANCH_PREFIX}${runId}`;

    // Resolve the base ref to a concrete SHA up front. The base ref is
    // user/project-derived; validate it (rejects leading `-` / odd chars) so it
    // can't be parsed as an option. NOTE: `git rev-parse` must NOT get a `--`
    // separator here — after `--` rev-parse treats args as path literals and
    // echoes them verbatim, which would corrupt the resolved SHA.
    const baseRef = opts.baseBranch && opts.baseBranch.length > 0 ? opts.baseBranch : 'HEAD';
    assertSafeRef(baseRef, 'base ref');
    const baseSha = (await this.git(repo, ['rev-parse', baseRef])).trim();

    await this.git(repo, ['worktree', 'add', worktreePath, '-b', branch, baseSha]);

    return { path: worktreePath, branch, baseSha };
  }

  /**
   * Diff the worktree's working tree (including uncommitted + untracked files)
   * against the base SHA.
   *
   * Staging everying first (`add -A`) then diffing `--cached` against the base
   * SHA captures new, modified and deleted files in one pass.
   */
  async diff(worktreePath: string, baseSha: string): Promise<WorktreeDiff> {
    const wt = resolve(worktreePath);
    // Stage everything so untracked/new files show up in the cached diff.
    await this.git(wt, ['add', '-A']);

    const patch = await this.git(wt, ['diff', '--cached', baseSha]);
    const numstat = await this.git(wt, ['diff', '--cached', '--numstat', baseSha]);

    let filesChanged = 0;
    let insertions = 0;
    let deletions = 0;
    for (const line of numstat.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      // Format: "<added>\t<deleted>\t<path>"; binary files use "-".
      const [addedStr, deletedStr] = trimmed.split('\t');
      filesChanged += 1;
      const added = Number.parseInt(addedStr, 10);
      const deleted = Number.parseInt(deletedStr, 10);
      if (Number.isFinite(added)) {
        insertions += added;
      }
      if (Number.isFinite(deleted)) {
        deletions += deleted;
      }
    }

    return { patch, filesChanged, insertions, deletions };
  }

  /**
   * Stage all changes and commit them in the worktree. Throws if there is
   * nothing to commit (no `--allow-empty`). Returns the new commit SHA.
   */
  async commitAll(worktreePath: string, message: string): Promise<string> {
    const wt = resolve(worktreePath);
    await this.git(wt, ['add', '-A']);
    await this.git(wt, ['commit', '-m', message]);
    return (await this.git(wt, ['rev-parse', 'HEAD'])).trim();
  }

  /**
   * Merge a run branch into the repo's current branch.
   *  - 'merge':  `git merge --no-ff <branch>` (a real merge commit).
   *  - 'squash': `git merge --squash <branch>` then commit, collapsing the
   *              run's history into a single commit.
   */
  async merge(repoPath: string, branch: string, strategy: MergeStrategy): Promise<void> {
    const repo = resolve(repoPath);
    // `branch` is user-derived; reject option-looking / unexpected values.
    // (git merge has no `--` end-of-options for the branch arg, so guarding the
    // value is the protection here.)
    assertSafeRef(branch, 'merge branch');
    if (strategy === 'squash') {
      await this.git(repo, ['merge', '--squash', branch]);
      await this.git(repo, ['commit', '-m', `Squash merge ${branch}`]);
    } else {
      await this.git(repo, ['merge', '--no-ff', branch, '-m', `Merge ${branch}`]);
    }
  }

  /**
   * Remove a worktree and delete its run branch. Force-removes so uncommitted
   * changes don't block teardown. Branch deletion is best-effort.
   */
  async remove(worktreePath: string): Promise<void> {
    const wt = resolve(worktreePath);
    // Determine the worktree's branch + its parent repo before removal.
    let branch: string | undefined;
    let repoCommonDir: string | undefined;
    try {
      branch = (await this.git(wt, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
      // The main repo's worktree path (where the branch ref lives).
      repoCommonDir = (
        await this.git(wt, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
      ).trim();
    } catch {
      /* worktree may be partially gone; continue with force remove */
    }

    // `git worktree remove` must be run from / against the owning repo; using
    // the worktree path itself works because git resolves the common dir.
    await this.git(wt, ['worktree', 'remove', '--force', wt]).catch(async () => {
      // If running from inside the (now-removed) wt fails, retry from repo.
      if (repoCommonDir) {
        const repoRoot = repoCommonDir.replace(new RegExp(`\\${sep}\\.git$`), '');
        await this.git(repoRoot, ['worktree', 'remove', '--force', wt]);
      }
    });

    // Delete the run branch from the owning repo (best effort). `branch` is
    // git-derived and already filtered to our prefix, but pass `--` so the
    // value can never be parsed as an option.
    if (branch && branch.startsWith(BRANCH_PREFIX) && repoCommonDir) {
      const repoRoot = repoCommonDir.replace(new RegExp(`\\${sep}\\.git$`), '');
      await this.git(repoRoot, ['branch', '-D', '--', branch]).catch(() => undefined);
    }
  }

  /** List the worktrees registered in a repo (optional helper). */
  async listWorktrees(repoPath: string): Promise<WorktreeInfo[]> {
    const repo = resolve(repoPath);
    const out = await this.git(repo, ['worktree', 'list', '--porcelain']);
    const infos: WorktreeInfo[] = [];
    let current: Partial<WorktreeInfo> = {};
    for (const line of out.split('\n')) {
      if (line.startsWith('worktree ')) {
        if (current.path) {
          infos.push({ path: current.path, head: current.head ?? '', branch: current.branch });
        }
        current = { path: line.slice('worktree '.length) };
      } else if (line.startsWith('HEAD ')) {
        current.head = line.slice('HEAD '.length);
      } else if (line.startsWith('branch ')) {
        current.branch = line.slice('branch '.length).replace('refs/heads/', '');
      }
    }
    if (current.path) {
      infos.push({ path: current.path, head: current.head ?? '', branch: current.branch });
    }
    return infos;
  }

  // --- internals ----------------------------------------------------------

  /**
   * Compute and validate the worktree path, guaranteeing it resolves under
   * worktreesRoot (prevents `..`/absolute-path escapes via runId/repoName).
   */
  private ensureUnderRoot(root: string, repoName: string, runId: string): string {
    const candidate = resolve(root, repoName, runId);
    const rootWithSep = root.endsWith(sep) ? root : root + sep;
    if (candidate !== root && !candidate.startsWith(rootWithSep)) {
      throw new Error(
        `Refusing to create worktree outside worktreesRoot: ${candidate} not under ${root}`,
      );
    }
    return candidate;
  }

  /** Run a git command with `-C <dir>` and return trimmed stdout. */
  private async git(dir: string, args: string[]): Promise<string> {
    try {
      const { stdout } = await execFileAsync('git', ['-C', dir, ...args], {
        maxBuffer: 64 * 1024 * 1024,
      });
      return stdout;
    } catch (err) {
      const e = err as { stderr?: string; message?: string };
      const detail = e.stderr?.trim() || e.message || 'unknown error';
      throw new Error(`git ${args.join(' ')} failed: ${detail}`);
    }
  }
}
