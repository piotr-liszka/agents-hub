import { cp, mkdir, readdir, rm, rmdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Copies the hub's own `hub-*` skills into a run's worktree just before the
 * agent spawns, and removes them again before the worktree is diffed/committed.
 *
 * The user chose per-run worktree injection (over a global `~/.claude/skills`
 * install): the skills ride along with the repo, always match the hub version,
 * and never touch the user's global config. They live in the worktree's
 * `.claude/skills/<name>` ONLY while the agent runs — {@link cleanup} strips
 * them before {@link RunService} captures the diff, so they never land in the
 * user's repository or show up in a review.
 *
 * Everything here is best-effort: a failure to inject or clean up is logged and
 * swallowed so it can never break a run.
 */
@Injectable()
export class SkillInjectorService {
  private readonly logger = new Logger(SkillInjectorService.name);

  constructor(private readonly config: ConfigService) {}

  /**
   * Absolute path to the directory holding the hub's canonical skills.
   * Defaults to `<cwd>/.agents/skills` (the daemon runs from the repo root);
   * override with `HUB_SKILLS_DIR` (e.g. in a packaged deployment).
   */
  private get sourceDir(): string {
    return this.config.get<string>('HUB_SKILLS_DIR') ?? join(process.cwd(), '.agents', 'skills');
  }

  /** Names of the `hub-*` skills available to inject (each has a SKILL.md). */
  private async hubSkillNames(): Promise<string[]> {
    try {
      const entries = await readdir(this.sourceDir, { withFileTypes: true });
      return entries
        .filter(
          (e) =>
            e.isDirectory() &&
            e.name.startsWith('hub-') &&
            existsSync(join(this.sourceDir, e.name, 'SKILL.md')),
        )
        .map((e) => e.name);
    } catch {
      return [];
    }
  }

  /**
   * Copy every `hub-*` skill into `<worktree>/.claude/skills/<name>`. Returns the
   * skill names that were injected (for symmetry / testing); never throws.
   */
  async inject(worktreePath: string): Promise<string[]> {
    const names = await this.hubSkillNames();
    if (names.length === 0) {
      return [];
    }
    const skillsRoot = join(worktreePath, '.claude', 'skills');
    const injected: string[] = [];
    try {
      await mkdir(skillsRoot, { recursive: true });
      for (const name of names) {
        await cp(join(this.sourceDir, name), join(skillsRoot, name), {
          recursive: true,
          dereference: true,
        });
        injected.push(name);
      }
      this.logger.log(`Injected ${injected.length} hub skill(s) into ${worktreePath}`);
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Failed to inject hub skills into ${worktreePath}: ${m}`);
    }
    return injected;
  }

  /**
   * Remove the injected `hub-*` skills from a worktree (and prune the now-empty
   * `.claude/skills` / `.claude` dirs if the hub created them). Called before the
   * diff is captured so the skills never appear in the user's changes. Only
   * removes `hub-*` entries, so a project's own `.claude/skills` is left intact.
   */
  async cleanup(worktreePath: string): Promise<void> {
    const skillsRoot = join(worktreePath, '.claude', 'skills');
    if (!existsSync(skillsRoot)) {
      return;
    }
    try {
      for (const name of await this.hubSkillNames()) {
        await rm(join(skillsRoot, name), { recursive: true, force: true });
      }
      // Prune the dirs the hub may have created, but only while empty so a
      // project's pre-existing skills/config are never touched.
      await rmdir(skillsRoot).catch(() => undefined);
      await rmdir(join(worktreePath, '.claude')).catch(() => undefined);
    } catch (err) {
      const m = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Failed to clean up hub skills in ${worktreePath}: ${m}`);
    }
  }
}
