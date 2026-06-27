import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Project } from '@agents-hub/server-database';
import type {
  ProjectContext,
  ProjectPreview,
  ProjectSkill,
  ProjectSpec,
  RegisterProjectRequest,
} from '@agents-hub/shared';
import { detectProject, faviconContentType, findFavicon } from './project-detect';

const execFileAsync = promisify(execFile);

/** Fallback git identity used for the `init` commit when none is configured. */
const FALLBACK_GIT_NAME = 'agents-hub';
const FALLBACK_GIT_EMAIL = 'agents-hub@localhost';

/**
 * A project entity decorated with the live `initialized` flag. Returned to the
 * controller, which serializes it to the client's `ProjectDto` (entity `Date`
 * timestamps become ISO strings over the wire — same as the raw-entity
 * responses from `register`).
 */
export type ProjectWithStatus = Project & { initialized: boolean; hasFavicon: boolean };

/** Directories searched (in order) for a project's skills. */
const SKILL_DIRS = ['.agents/skills', '.claude/skills'] as const;
/** Directories searched (first existing wins) for a project's specs/docs. */
const SPEC_DIRS = ['specs', 'docs/specs', '.agents/specs', 'docs'] as const;

/**
 * Mutations and on-disk reads for registered projects. The thin `GET /projects`
 * list stays on the controller's repository; everything that touches the
 * filesystem (registration detection, per-project skills/specs) lives here.
 */
@Injectable()
export class ProjectsService {
  constructor(
    @InjectRepository(Project)
    private readonly projects: Repository<Project>,
  ) {}

  /**
   * List registered projects (name ascending), each decorated with a live
   * `initialized` flag. The flag is computed off disk rather than persisted so
   * it always reflects the repo's current state (e.g. right after the user
   * clicks "Initialize").
   */
  async list(): Promise<ProjectWithStatus[]> {
    const rows = await this.projects.find({ order: { name: 'ASC' } });
    return Promise.all(rows.map((p) => this.toDto(p)));
  }

  /**
   * Create the repo's first commit so runs can start. A run resolves its base
   * ref with `git rev-parse HEAD`, which fails on an unborn HEAD (no commits);
   * this gives the repo a real HEAD.
   *
   * - Idempotent: if the repo already has commits, returns it unchanged.
   * - When the working tree is empty (no files besides `.git`), seeds an empty
   *   `README.md` so there is something to commit.
   * - Stages everything and commits as "init", refreshing `defaultBranch` from
   *   the now-resolvable HEAD.
   */
  async initialize(id: string): Promise<ProjectWithStatus> {
    const project = await this.projects.findOne({ where: { id } });
    if (!project) {
      throw new NotFoundException(`Project not found: ${id}`);
    }
    const repo = project.absPath;
    if (!existsSync(join(repo, '.git'))) {
      throw new BadRequestException(`Not a git repository: ${repo}`);
    }
    if (await this.hasCommits(repo)) {
      return this.toDto(project);
    }

    if (!hasTrackableFiles(repo)) {
      writeFileSync(join(repo, 'README.md'), '');
    }
    await this.git(repo, ['add', '-A']);
    await this.git(repo, [...(await this.commitIdentityArgs(repo)), 'commit', '-m', 'init']);

    project.defaultBranch = currentBranch(repo);
    const saved = await this.projects.save(project);
    return this.toDto(saved);
  }

  /**
   * Register a local git repo by absolute path. Idempotent on `absPath`: an
   * existing (or previously removed) project for the same path is returned /
   * restored rather than duplicated.
   */
  async register(dto: RegisterProjectRequest): Promise<Project> {
    const absPath = dto.absPath?.trim();
    if (!absPath) {
      throw new BadRequestException('absPath is required');
    }
    // Registration is intentionally NOT limited to Settings.projectRoots: the
    // dashboard lets the user browse the filesystem and add any git repo. The
    // security boundary is the daemon being loopback-only with a CORS allow-list
    // (so a web page can't register paths cross-origin) and git always running
    // via execFile (no shell). We still require an absolute path so a stored
    // `absPath` is never resolved relative to the daemon's cwd at run time.
    if (!isAbsolute(absPath)) {
      throw new BadRequestException(`absPath must be an absolute path: ${absPath}`);
    }
    if (!existsSync(absPath) || !isDirectory(absPath)) {
      throw new BadRequestException(`Not a directory: ${absPath}`);
    }
    if (!existsSync(join(absPath, '.git'))) {
      throw new BadRequestException(`Not a git repository: ${absPath}`);
    }

    const existing = await this.projects.findOne({
      where: { absPath },
      withDeleted: true,
    });
    if (existing) {
      existing.deletedAt = null;
      existing.enabled = true;
      if (dto.name) {
        existing.name = dto.name;
      }
      if (dto.tags) {
        existing.tags = dto.tags;
      }
      return this.projects.save(existing);
    }

    const project = this.projects.create({
      name: dto.name?.trim() || basename(absPath),
      absPath,
      defaultBranch: currentBranch(absPath),
      tags: dto.tags ?? [],
      detected: detectProject(absPath),
      enabled: true,
    });
    return this.projects.save(project);
  }

  /**
   * Set or clear a project's review-recording config. `null` clears it, which
   * disables auto-recording for the project. 404 when the project is missing.
   */
  async setPreview(id: string, preview: ProjectPreview | null): Promise<ProjectWithStatus> {
    const project = await this.projects.findOne({ where: { id } });
    if (!project) {
      throw new NotFoundException(`Project not found: ${id}`);
    }
    project.preview = preview;
    const saved = await this.projects.save(project);
    return this.toDto(saved);
  }

  /** Soft-delete (unregister) a project. 404 when it does not exist. */
  async remove(id: string): Promise<void> {
    const project = await this.projects.findOne({ where: { id } });
    if (!project) {
      throw new NotFoundException(`Project not found: ${id}`);
    }
    await this.projects.softRemove(project);
  }

  /** Read the skills and specs loaded for a project off disk. */
  async context(id: string): Promise<ProjectContext> {
    const project = await this.projects.findOne({ where: { id } });
    if (!project) {
      throw new NotFoundException(`Project not found: ${id}`);
    }
    return {
      skills: readSkills(project.absPath),
      specs: readSpecs(project.absPath),
    };
  }

  /**
   * Record that a project was selected as the current one. Drives the topbar
   * switcher's "most recently opened first" order. 404 when the project is
   * missing.
   */
  async touchOpened(id: string): Promise<ProjectWithStatus> {
    const project = await this.projects.findOne({ where: { id } });
    if (!project) {
      throw new NotFoundException(`Project not found: ${id}`);
    }
    project.lastOpenedAt = new Date();
    const saved = await this.projects.save(project);
    return this.toDto(saved);
  }

  /**
   * Resolve the project's favicon file for streaming (absolute path, content
   * type, basename). 404 when the project is missing or has no favicon on disk.
   */
  async getFavicon(id: string): Promise<{ path: string; contentType: string; filename: string }> {
    const project = await this.projects.findOne({ where: { id } });
    if (!project) {
      throw new NotFoundException(`Project not found: ${id}`);
    }
    const rel = findFavicon(project.absPath);
    if (!rel) {
      throw new NotFoundException(`No favicon for project: ${id}`);
    }
    return {
      path: join(project.absPath, rel),
      contentType: faviconContentType(rel),
      filename: basename(rel),
    };
  }

  /** Decorate a project entity with its live `initialized` + `hasFavicon` flags. */
  private async toDto(project: Project): Promise<ProjectWithStatus> {
    return Object.assign(project, {
      initialized: await this.hasCommits(project.absPath),
      hasFavicon: findFavicon(project.absPath) !== null,
    });
  }

  /** True when the repo has at least one commit (a resolvable HEAD). */
  private async hasCommits(repo: string): Promise<boolean> {
    try {
      await this.git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD']);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * `-c user.name=… -c user.email=…` prefix for the init commit, supplied only
   * when the repo has no committer identity configured — so a user's real
   * git identity is never overridden.
   */
  private async commitIdentityArgs(repo: string): Promise<string[]> {
    const configured = await this.git(repo, ['config', 'user.email'])
      .then((out) => out.trim().length > 0)
      .catch(() => false);
    return configured
      ? []
      : ['-c', `user.name=${FALLBACK_GIT_NAME}`, '-c', `user.email=${FALLBACK_GIT_EMAIL}`];
  }

  /** Run a git command with `-C <repo>` and return trimmed stdout. */
  private async git(repo: string, args: string[]): Promise<string> {
    const { stdout } = await execFileAsync('git', ['-C', repo, ...args]);
    return stdout.trim();
  }
}

/**
 * True when the repo's working tree contains any file other than `.git` —
 * i.e. there is something for `git add -A` to commit.
 */
function hasTrackableFiles(repo: string): boolean {
  return safeReaddir(repo).some((entry) => entry.name !== '.git');
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function currentBranch(repo: string): string | null {
  try {
    // execFile (argv, no shell): the repo path is an argument, never
    // interpolated into a shell string — a path containing shell metacharacters
    // can't trigger command execution.
    return (
      execFileSync('git', ['-C', repo, 'rev-parse', '--abbrev-ref', 'HEAD'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim() || null
    );
  } catch {
    return null;
  }
}

function readSkills(absPath: string): ProjectSkill[] {
  const names = new Set<string>();

  // skills-lock.json — keys of the `skills` object.
  try {
    const lock = JSON.parse(readFileSync(join(absPath, 'skills-lock.json'), 'utf8')) as {
      skills?: Record<string, unknown>;
    };
    for (const name of Object.keys(lock.skills ?? {})) {
      names.add(name);
    }
  } catch {
    /* no lockfile / unreadable */
  }

  // Convention dirs — each child directory is one skill.
  for (const rel of SKILL_DIRS) {
    for (const dirent of safeReaddir(join(absPath, rel))) {
      if (dirent.isDirectory()) {
        names.add(dirent.name);
      }
    }
  }

  return [...names].sort((a, b) => a.localeCompare(b)).map((name) => ({ name }));
}

function readSpecs(absPath: string): ProjectSpec[] {
  for (const rel of SPEC_DIRS) {
    const dir = join(absPath, rel);
    const files = safeReaddir(dir)
      .filter((d) => d.isFile() && d.name.toLowerCase().endsWith('.md'))
      .map((d) => d.name);
    if (files.length === 0) {
      continue;
    }
    return files
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({ name, status: readSpecStatus(join(dir, name)) }));
  }
  return [];
}

/** Pull a `status:` value out of leading YAML frontmatter, if any. */
function readSpecStatus(file: string): string | null {
  try {
    const head = readFileSync(file, 'utf8').slice(0, 512);
    if (!head.startsWith('---')) {
      return null;
    }
    const end = head.indexOf('\n---', 3);
    const frontmatter = end === -1 ? head : head.slice(0, end);
    const match = /^status:\s*(.+)$/m.exec(frontmatter);
    return match ? match[1].trim() : null;
  } catch {
    return null;
  }
}

function safeReaddir(dir: string) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}
