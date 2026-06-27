import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import { promisify } from 'node:util';
import { BadRequestException, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { type MergeGate, Project, Run } from '@agents-hub/server-database';
import { WorktreeService } from '@agents-hub/server-worktrees';
import { RunSupportService } from './run-support.service';

const execFileAsync = promisify(execFile);

/** Default timeout (ms) for a merge-gate test command. */
const GATE_TEST_TIMEOUT_MS = 10 * 60 * 1000;

/** How many trailing bytes of test output to surface in a gate failure. */
const GATE_OUTPUT_TAIL_BYTES = 2048;

/** Result of evaluating the merge gate against a reviewed run. */
export interface GateResult {
  passed: boolean;
  reasons: string[];
  testOutput?: string;
}

/**
 * Evaluates the merge gate for a reviewed run WITHOUT merging. Extracted from
 * {@link RunService} so the gate's rules (deny globs, size caps, test command)
 * and its helpers live in one focused place. Both the controller (via
 * RunService) and the approve path call {@link evaluateGate}; its 422 response
 * body shape `{ message, reasons, testOutput? }` is owned by RunService.approve.
 */
@Injectable()
export class MergeGateService implements OnModuleDestroy {
  constructor(
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    @InjectRepository(Project) private readonly projects: Repository<Project>,
    private readonly worktrees: WorktreeService,
    private readonly support: RunSupportService,
  ) {}

  /** No-op teardown hook; present so this provider can hold resources later. */
  onModuleDestroy(): void {
    /* nothing to clean up today */
  }

  /**
   * Evaluate the merge gate for a reviewed run WITHOUT merging (dry-run).
   * Loads `Settings.mergeGate` and the run's worktree diff and checks, in
   * order: deny-glob matches, file-count cap, insertion cap, then (if
   * `runTests`) the configured/detected test command run in the worktree.
   * Returns every failing reason found; `passed` is true only when none fire.
   */
  async evaluateGate(id: string): Promise<GateResult> {
    const run = await this.runs.findOne({ where: { id } });
    if (!run) {
      throw new BadRequestException(`Run not found: ${id}`);
    }
    const iso = run.isolation;
    if (!iso) {
      throw new BadRequestException(`Run ${id} has no isolation worktree to gate`);
    }
    const settings = await this.support.requireSettings();
    const gate: MergeGate = settings.mergeGate;
    const reasons: string[] = [];

    // Diff the worktree against its base SHA for changed paths + size stats.
    const diff = await this.worktrees.diff(iso.worktreePath, iso.baseSha);
    const changedPaths = this.changedPathsFromPatch(diff.patch);

    // 1) Deny-glob matches block the merge.
    for (const glob of gate.denyGlobs ?? []) {
      const re = globToRegExp(glob);
      const hit = changedPaths.find((p) => re.test(p) || re.test(basename(p)));
      if (hit) {
        reasons.push(`changed file matches deny glob "${glob}": ${hit}`);
      }
    }

    // 2) Size caps.
    if (gate.maxFiles != null && diff.filesChanged > gate.maxFiles) {
      reasons.push(`too many files changed: ${diff.filesChanged} > ${gate.maxFiles}`);
    }
    if (gate.maxInsertions != null && diff.insertions > gate.maxInsertions) {
      reasons.push(`too many insertions: ${diff.insertions} > ${gate.maxInsertions}`);
    }

    // 3) Tests: explicit gate command, else the project's detected test cmd.
    let testOutput: string | undefined;
    if (gate.runTests) {
      const project = await this.projects.findOne({ where: { id: run.projectId } });
      const testCommand = gate.testCommand ?? project?.detected?.testCmd;
      if (testCommand) {
        const res = await this.runTestCommand(iso.worktreePath, testCommand);
        testOutput = res.output;
        if (res.exitCode !== 0) {
          reasons.push(`test command failed (exit ${res.exitCode}): ${testCommand}`);
        }
      } else {
        reasons.push('runTests is enabled but no testCommand or detected test cmd');
      }
    }

    return { passed: reasons.length === 0, reasons, testOutput };
  }

  /**
   * Run the gate's test command inside the worktree via a shell, capturing the
   * tail of combined stdout+stderr. A non-zero exit (or timeout, surfaced as a
   * non-zero exit code) is reported to the caller, not thrown.
   */
  private async runTestCommand(
    cwd: string,
    command: string,
  ): Promise<{ exitCode: number; output: string }> {
    try {
      // TRUST BOUNDARY: `command` is OPERATOR-controlled — it comes from
      // Settings.mergeGate.testCommand or the project's `detected.testCmd`,
      // never from a run request or the agent's output. Running it through a
      // shell is therefore intentional and not an injection vector.
      const { stdout, stderr } = await execFileAsync('bash', ['-lc', command], {
        cwd,
        timeout: GATE_TEST_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
      });
      return { exitCode: 0, output: tail(`${stdout}${stderr}`, GATE_OUTPUT_TAIL_BYTES) };
    } catch (err) {
      const e = err as { code?: number; killed?: boolean; stdout?: string; stderr?: string };
      const combined = `${e.stdout ?? ''}${e.stderr ?? ''}`;
      // A timeout kill surfaces with no numeric exit code; treat as failure.
      const exitCode = typeof e.code === 'number' ? e.code : 1;
      const suffix = e.killed ? `\n[gate] test command timed out` : '';
      return { exitCode, output: tail(`${combined}${suffix}`, GATE_OUTPUT_TAIL_BYTES) };
    }
  }

  /**
   * Extract changed file paths from a unified diff. Reads the `+++ b/<path>`
   * (or `--- a/<path>` for deletes) headers so we get the post-image path of
   * adds/modifies and the pre-image path of deletes.
   */
  private changedPathsFromPatch(patch: string): string[] {
    const paths = new Set<string>();
    for (const line of patch.split('\n')) {
      let raw: string | undefined;
      if (line.startsWith('+++ ')) raw = line.slice(4).trim();
      else if (line.startsWith('--- ')) raw = line.slice(4).trim();
      else continue;
      if (!raw || raw === '/dev/null') continue;
      // Strip the a/ or b/ prefix git uses.
      const p = raw.replace(/^[ab]\//, '');
      if (p && p !== '/dev/null') paths.add(p);
    }
    return [...paths];
  }
}

/**
 * Minimal glob → RegExp for merge-gate deny globs. Supports `**` (any path,
 * crossing `/`), `*` (any run of non-`/` chars), and `?` (one non-`/` char);
 * everything else is matched literally. Anchored to the full string. This is a
 * deliberately small substitute for `minimatch` (not installed).
 */
function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        // `**` → any chars including `/`. Consume an optional following slash
        // so `**/x` also matches a top-level `x`.
        i++;
        if (glob[i + 1] === '/') i++;
        re += '.*';
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${re}$`);
}

/** Keep only the last `maxBytes` of a string, prefixing a truncation marker. */
function tail(text: string, maxBytes: number): string {
  if (text.length <= maxBytes) return text;
  return `…[truncated]\n${text.slice(text.length - maxBytes)}`;
}

/**
 * Internal helpers exposed for unit tests only. NOT part of the public API and
 * not re-exported from the lib barrel — kept here so the deterministic pieces
 * (glob compilation, patch-path extraction) can be pinned without driving the
 * full async {@link MergeGateService.evaluateGate} path.
 */
export const __testing = {
  globToRegExp,
  changedPathsFromPatch: (patch: string): string[] =>
    MergeGateService.prototype['changedPathsFromPatch'].call(null, patch),
};
