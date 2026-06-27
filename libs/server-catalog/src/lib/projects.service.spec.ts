import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import type { Project } from '@agents-hub/server-database';
import { ProjectsService } from './projects.service';

type RepoMock = {
  find: ReturnType<typeof vi.fn>;
  findOne: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
  softRemove: ReturnType<typeof vi.fn>;
};

describe('ProjectsService', () => {
  let repo: RepoMock;
  let service: ProjectsService;
  let dir: string;
  const cleanup: string[] = [];

  /** A temp directory that looks like a git repo (fake `.git`, no real history). */
  function gitDir(): string {
    const d = mkdtempSync(join(tmpdir(), 'ah-proj-'));
    mkdirSync(join(d, '.git'));
    return d;
  }

  /** A real, empty git repo (initialized via `git init`, no commits). */
  function realRepo(): string {
    const d = mkdtempSync(join(tmpdir(), 'ah-real-'));
    execFileSync('git', ['-C', d, 'init', '-q']);
    cleanup.push(d);
    return d;
  }

  /** Stage everything and make a commit in a repo (configures a local identity). */
  function commitAll(repo: string, message = 'seed'): void {
    execFileSync('git', ['-C', repo, 'config', 'user.email', 'test@local']);
    execFileSync('git', ['-C', repo, 'config', 'user.name', 'test']);
    execFileSync('git', ['-C', repo, 'add', '-A']);
    execFileSync('git', ['-C', repo, 'commit', '-q', '-m', message]);
  }

  beforeEach(() => {
    repo = {
      find: vi.fn(),
      findOne: vi.fn(),
      create: vi.fn((x) => x),
      save: vi.fn((x) => Promise.resolve({ id: 'p1', ...x })),
      softRemove: vi.fn(() => Promise.resolve()),
    };
    service = new ProjectsService(repo as unknown as Repository<Project>);
    dir = '';
  });
  afterEach(() => {
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
    for (const d of cleanup.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  describe('register', () => {
    it('rejects a blank path', async () => {
      await expect(service.register({ absPath: '  ' })).rejects.toThrow(BadRequestException);
    });

    it('rejects a relative path', async () => {
      await expect(service.register({ absPath: 'relative/repo' })).rejects.toThrow(/absolute/i);
    });

    it('rejects a non-existent directory', async () => {
      await expect(service.register({ absPath: '/no/such/dir/here' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('rejects a directory that is not a git repo', async () => {
      dir = mkdtempSync(join(tmpdir(), 'ah-proj-'));
      await expect(service.register({ absPath: dir })).rejects.toThrow(/not a git repository/i);
    });

    it('creates a new project with the directory base name and detection', async () => {
      dir = gitDir();
      writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ dependencies: { '@angular/core': '^21' } }),
      );
      repo.findOne.mockResolvedValue(null);

      const result = await service.register({ absPath: dir });

      expect(repo.create).toHaveBeenCalledOnce();
      const created = repo.create.mock.calls[0][0];
      expect(created.absPath).toBe(dir);
      expect(created.name).toBe(dir.split('/').pop());
      expect(created.detected.frameworks).toEqual(['Angular']);
      expect(result.id).toBe('p1');
    });

    it('honours an explicit name and tags', async () => {
      dir = gitDir();
      repo.findOne.mockResolvedValue(null);
      await service.register({ absPath: dir, name: 'My App', tags: ['fleet'] });
      const created = repo.create.mock.calls[0][0];
      expect(created.name).toBe('My App');
      expect(created.tags).toEqual(['fleet']);
    });

    it('passes the repo path as an argv argument, never through a shell (no command injection)', async () => {
      // A real repo whose directory NAME is a shell command substitution. With
      // execFile (no shell) the branch lookup runs git against the literal path;
      // the old execSync(`git -C "${repo}" ...`) would have executed the `$(...)`.
      const parent = mkdtempSync(join(tmpdir(), 'ah-inj-'));
      cleanup.push(parent);
      const markerName = 'ah_injection_marker_zz';
      // Where the injected `touch` would land (the shell's cwd) if it ran.
      const marker = join(process.cwd(), markerName);
      rmSync(marker, { force: true });
      const evilDir = join(parent, `r$(touch ${markerName})`);
      mkdirSync(evilDir);
      execFileSync('git', ['-C', evilDir, 'init', '-q']);
      repo.findOne.mockResolvedValue(null);

      try {
        await service.register({ absPath: evilDir });
        expect(existsSync(marker)).toBe(false);
      } finally {
        rmSync(marker, { force: true });
      }
    });

    it('is idempotent: restores/returns an existing project for the same path', async () => {
      dir = gitDir();
      const existing = {
        id: 'old',
        absPath: dir,
        deletedAt: new Date(),
        enabled: false,
        name: 'old',
        tags: [],
      } as unknown as Project;
      repo.findOne.mockResolvedValue(existing);

      await service.register({ absPath: dir, name: 'renamed' });

      expect(repo.create).not.toHaveBeenCalled();
      const saved = repo.save.mock.calls[0][0];
      expect(saved.deletedAt).toBeNull();
      expect(saved.enabled).toBe(true);
      expect(saved.name).toBe('renamed');
    });
  });

  describe('remove', () => {
    it('soft-removes an existing project', async () => {
      const project = { id: 'p1' } as Project;
      repo.findOne.mockResolvedValue(project);
      await service.remove('p1');
      expect(repo.softRemove).toHaveBeenCalledWith(project);
    });

    it('throws NotFound when the project does not exist', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.remove('nope')).rejects.toThrow(NotFoundException);
    });
  });

  describe('context', () => {
    it('throws NotFound when the project does not exist', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.context('nope')).rejects.toThrow(NotFoundException);
    });

    it('reads skills (lockfile + convention dirs) and specs (frontmatter status)', async () => {
      dir = gitDir();
      writeFileSync(
        join(dir, 'skills-lock.json'),
        JSON.stringify({ skills: { vitest: {}, typeorm: {} } }),
      );
      mkdirSync(join(dir, '.agents', 'skills', 'self-review'), { recursive: true });
      mkdirSync(join(dir, 'docs'));
      writeFileSync(join(dir, 'docs', 'oauth.md'), '---\nstatus: review\n---\n# OAuth');
      writeFileSync(join(dir, 'docs', 'plain.md'), '# Plain doc');
      repo.findOne.mockResolvedValue({ id: 'p1', absPath: dir } as Project);

      const ctx = await service.context('p1');

      expect(ctx.skills.map((s) => s.name)).toEqual(['self-review', 'typeorm', 'vitest']);
      expect(ctx.specs).toEqual([
        { name: 'oauth.md', status: 'review' },
        { name: 'plain.md', status: null },
      ]);
    });

    it('returns empty skills/specs when nothing is on disk', async () => {
      dir = gitDir();
      repo.findOne.mockResolvedValue({ id: 'p1', absPath: dir } as Project);
      const ctx = await service.context('p1');
      expect(ctx.skills).toEqual([]);
      expect(ctx.specs).toEqual([]);
    });
  });

  describe('list', () => {
    it('decorates each project with live `initialized` + `hasFavicon` flags', async () => {
      const empty = realRepo();
      const withCommit = realRepo();
      writeFileSync(join(withCommit, 'a.txt'), 'hi');
      mkdirSync(join(withCommit, 'public'));
      writeFileSync(join(withCommit, 'public', 'favicon.ico'), 'icon');
      commitAll(withCommit);
      repo.find.mockResolvedValue([
        { id: '1', name: 'alpha', absPath: empty },
        { id: '2', name: 'beta', absPath: withCommit },
      ] as unknown as Project[]);

      const result = await service.list();

      expect(repo.find).toHaveBeenCalledWith({ order: { name: 'ASC' } });
      expect(result.map((p) => [p.id, p.initialized, p.hasFavicon])).toEqual([
        ['1', false, false],
        ['2', true, true],
      ]);
    });
  });

  describe('touchOpened', () => {
    it('throws NotFound when the project does not exist', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.touchOpened('nope')).rejects.toThrow(NotFoundException);
    });

    it('stamps lastOpenedAt and returns the decorated project', async () => {
      dir = gitDir();
      repo.findOne.mockResolvedValue({ id: 'p1', absPath: dir } as Project);

      const result = await service.touchOpened('p1');

      expect(repo.save.mock.calls[0][0].lastOpenedAt).toBeInstanceOf(Date);
      expect(result.id).toBe('p1');
    });
  });

  describe('getFavicon', () => {
    it('throws NotFound when the project does not exist', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.getFavicon('nope')).rejects.toThrow(NotFoundException);
    });

    it('throws NotFound when the repo has no favicon on disk', async () => {
      dir = gitDir();
      repo.findOne.mockResolvedValue({ id: 'p1', absPath: dir } as Project);
      await expect(service.getFavicon('p1')).rejects.toThrow(/no favicon/i);
    });

    it('resolves path, content-type and filename for a favicon', async () => {
      dir = gitDir();
      mkdirSync(join(dir, 'public'));
      writeFileSync(join(dir, 'public', 'favicon.svg'), '<svg/>');
      repo.findOne.mockResolvedValue({ id: 'p1', absPath: dir } as Project);

      const result = await service.getFavicon('p1');

      expect(result.path).toBe(join(dir, 'public', 'favicon.svg'));
      expect(result.contentType).toBe('image/svg+xml');
      expect(result.filename).toBe('favicon.svg');
    });

    it('falls back to an Nx apps/* favicon when no top-level one exists', async () => {
      dir = gitDir();
      mkdirSync(join(dir, 'apps', 'web', 'public'), { recursive: true });
      writeFileSync(join(dir, 'apps', 'web', 'public', 'favicon.ico'), 'icon');
      repo.findOne.mockResolvedValue({ id: 'p1', absPath: dir } as Project);

      const result = await service.getFavicon('p1');

      expect(result.path).toBe(join(dir, 'apps', 'web', 'public', 'favicon.ico'));
      expect(result.contentType).toBe('image/x-icon');
    });
  });

  describe('initialize', () => {
    it('throws NotFound when the project does not exist', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.initialize('nope')).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequest when the path is not a git repo', async () => {
      dir = mkdtempSync(join(tmpdir(), 'ah-proj-'));
      repo.findOne.mockResolvedValue({ id: 'p1', absPath: dir } as Project);
      await expect(service.initialize('p1')).rejects.toThrow(/not a git repository/i);
    });

    it('seeds an empty README and commits "init" for an empty repo', async () => {
      const empty = realRepo();
      repo.findOne.mockResolvedValue({ id: 'p1', absPath: empty } as Project);

      const result = await service.initialize('p1');

      expect(existsSync(join(empty, 'README.md'))).toBe(true);
      expect(readFileSync(join(empty, 'README.md'), 'utf8')).toBe('');
      expect(result.initialized).toBe(true);
      // A real HEAD now resolves, so defaultBranch is populated.
      expect(result.defaultBranch).toBeTruthy();
      const log = execFileSync('git', ['-C', empty, 'log', '--oneline'], { encoding: 'utf8' });
      expect(log).toMatch(/init/);
    });

    it('commits existing files without seeding a README', async () => {
      const repoDir = realRepo();
      writeFileSync(join(repoDir, 'main.ts'), 'export const x = 1;');
      repo.findOne.mockResolvedValue({ id: 'p1', absPath: repoDir } as Project);

      const result = await service.initialize('p1');

      expect(existsSync(join(repoDir, 'README.md'))).toBe(false);
      expect(result.initialized).toBe(true);
      const tracked = execFileSync('git', ['-C', repoDir, 'ls-files'], { encoding: 'utf8' });
      expect(tracked).toContain('main.ts');
    });

    it('is idempotent when the repo already has commits', async () => {
      const repoDir = realRepo();
      writeFileSync(join(repoDir, 'a.txt'), 'hi');
      commitAll(repoDir, 'existing');
      repo.findOne.mockResolvedValue({ id: 'p1', absPath: repoDir } as Project);

      const result = await service.initialize('p1');

      expect(result.initialized).toBe(true);
      // No new commit was made.
      const count = execFileSync('git', ['-C', repoDir, 'rev-list', '--count', 'HEAD'], {
        encoding: 'utf8',
      }).trim();
      expect(count).toBe('1');
      expect(repo.save).not.toHaveBeenCalled();
    });
  });

  describe('setPreview', () => {
    it('throws NotFound when the project does not exist', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(
        service.setPreview('nope', { cmd: 'pnpm dev', url: 'http://localhost:4200' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('persists a preview config on the project', async () => {
      const empty = realRepo();
      repo.findOne.mockResolvedValue({ id: 'p1', absPath: empty } as Project);
      const preview = { cmd: 'pnpm dev', url: 'http://localhost:4200', readyTimeoutMs: 90_000 };

      const result = await service.setPreview('p1', preview);

      expect(repo.save.mock.calls[0][0].preview).toEqual(preview);
      expect(result.preview).toEqual(preview);
    });

    it('clears the preview config when given null', async () => {
      const empty = realRepo();
      repo.findOne.mockResolvedValue({
        id: 'p1',
        absPath: empty,
        preview: { cmd: 'x', url: 'http://localhost' },
      } as unknown as Project);

      const result = await service.setPreview('p1', null);

      expect(repo.save.mock.calls[0][0].preview).toBeNull();
      expect(result.preview).toBeNull();
    });
  });
});
