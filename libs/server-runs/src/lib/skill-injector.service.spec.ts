import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SkillInjectorService } from './skill-injector.service';

function configMock(sourceDir: string) {
  return {
    get: (k: string) => (k === 'HUB_SKILLS_DIR' ? sourceDir : undefined),
  } as never;
}

describe('SkillInjectorService', () => {
  let root: string;
  let sourceDir: string;
  let worktree: string;
  let svc: SkillInjectorService;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'hub-skills-'));
    sourceDir = join(root, 'skills');
    worktree = join(root, 'wt');
    mkdirSync(worktree, { recursive: true });
    // Two valid hub skills, a non-hub skill (ignored), a hub dir w/o SKILL.md.
    for (const [name, hasSkill] of [
      ['hub-plan', true],
      ['hub-record', true],
      ['angular-developer', true],
      ['hub-broken', false],
    ] as const) {
      const d = join(sourceDir, name);
      mkdirSync(d, { recursive: true });
      if (hasSkill) {
        writeFileSync(join(d, 'SKILL.md'), `# ${name}`);
      }
    }
    svc = new SkillInjectorService(configMock(sourceDir));
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('injects only hub-* skills that have a SKILL.md', async () => {
    const injected = await svc.inject(worktree);
    expect(injected.sort()).toEqual(['hub-plan', 'hub-record']);
    expect(existsSync(join(worktree, '.claude', 'skills', 'hub-plan', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(worktree, '.claude', 'skills', 'angular-developer'))).toBe(false);
    expect(existsSync(join(worktree, '.claude', 'skills', 'hub-broken'))).toBe(false);
  });

  it('cleanup removes injected hub skills and prunes the empty dirs it created', async () => {
    await svc.inject(worktree);
    await svc.cleanup(worktree);
    expect(existsSync(join(worktree, '.claude', 'skills', 'hub-plan'))).toBe(false);
    expect(existsSync(join(worktree, '.claude'))).toBe(false);
  });

  it("cleanup leaves a project's own skills intact (only removes hub-*)", async () => {
    const own = join(worktree, '.claude', 'skills', 'my-skill');
    mkdirSync(own, { recursive: true });
    writeFileSync(join(own, 'SKILL.md'), '# mine');
    await svc.inject(worktree);
    await svc.cleanup(worktree);
    expect(existsSync(join(worktree, '.claude', 'skills', 'hub-plan'))).toBe(false);
    expect(existsSync(own)).toBe(true);
  });

  it('is a safe no-op when the source dir is missing', async () => {
    const svc2 = new SkillInjectorService(configMock(join(root, 'does-not-exist')));
    expect(await svc2.inject(worktree)).toEqual([]);
    await expect(svc2.cleanup(worktree)).resolves.toBeUndefined();
  });
});
