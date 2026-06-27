import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ProjectsApi, ProjectStore } from '@agents-hub/web-shared';
import type { BrowseResponse, FsEntry, ProjectDto } from '@agents-hub/shared';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProjectsComponent } from './projects.component';

function project(id: string, absPath: string, initialized = true): ProjectDto {
  return {
    id,
    name: id,
    absPath,
    defaultBranch: 'main',
    tags: [],
    detected: { frameworks: ['Angular'] },
    enabled: true,
    preview: null,
    lastRunAt: null,
    lastOpenedAt: null,
    createdAt: '2026-06-24T00:00:00Z',
    updatedAt: '2026-06-24T00:00:00Z',
    hasFavicon: false,
    initialized,
  };
}

function entry(name: string, isGitRepo: boolean): FsEntry {
  return { name, absPath: `/code/${name}`, isDir: true, isGitRepo };
}

describe('ProjectsComponent', () => {
  let api: {
    browse: ReturnType<typeof vi.fn>;
    register: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    initialize: ReturnType<typeof vi.fn>;
    context: ReturnType<typeof vi.fn>;
    setPreview: ReturnType<typeof vi.fn>;
  };
  let store: {
    projects: ReturnType<typeof signal<ProjectDto[]>>;
    current: ReturnType<typeof signal<ProjectDto | null>>;
    loaded: ReturnType<typeof signal<boolean>>;
    error: ReturnType<typeof signal<string | null>>;
    load: ReturnType<typeof vi.fn>;
    select: ReturnType<typeof vi.fn>;
  };

  const browseRes: BrowseResponse = {
    path: '/code',
    parent: '/',
    entries: [entry('alpha', false), entry('beta', true)],
  };

  function create() {
    const fixture = TestBed.createComponent(ProjectsComponent);
    fixture.detectChanges();
    return fixture;
  }

  beforeEach(async () => {
    api = {
      browse: vi.fn().mockReturnValue(of(browseRes)),
      register: vi.fn().mockReturnValue(of(project('beta', '/code/beta'))),
      remove: vi.fn().mockReturnValue(of(undefined)),
      initialize: vi.fn().mockReturnValue(of(project('alpha', '/code/alpha', true))),
      context: vi.fn().mockReturnValue(of({ skills: [], specs: [] })),
      setPreview: vi.fn().mockReturnValue(of(project('alpha', '/code/alpha'))),
    };
    store = {
      projects: signal<ProjectDto[]>([project('alpha', '/code/alpha')]),
      current: signal<ProjectDto | null>(project('alpha', '/code/alpha')),
      loaded: signal(true),
      error: signal<string | null>(null),
      load: vi.fn(),
      select: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [ProjectsComponent],
      providers: [
        provideRouter([]),
        { provide: ProjectsApi, useValue: api },
        { provide: ProjectStore, useValue: store },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('browses the home directory on init and populates the listing', () => {
    const c = create().componentInstance;
    expect(api.browse).toHaveBeenCalledWith(undefined);
    expect(c.path()).toBe('/code');
    expect(c.parent()).toBe('/');
    expect(c.entries().length).toBe(2);
  });

  it('loads projects on init only when the store is not already loaded', () => {
    store.loaded.set(false);
    create();
    expect(store.load).toHaveBeenCalledOnce();
  });

  it('open() drills into a directory', () => {
    const c = create().componentInstance;
    c.open(entry('beta', true));
    expect(api.browse).toHaveBeenLastCalledWith('/code/beta');
  });

  it('goUp() browses the parent directory', () => {
    const c = create().componentInstance;
    c.goUp();
    expect(api.browse).toHaveBeenLastCalledWith('/');
  });

  it('register() registers, selects the new project, and refreshes the list', () => {
    const c = create().componentInstance;
    c.register('/code/beta');
    expect(api.register).toHaveBeenCalledWith({ absPath: '/code/beta' });
    expect(store.select).toHaveBeenCalledWith('beta');
    expect(store.load).toHaveBeenCalled();
  });

  it('register() surfaces an error and clears the in-flight flag', () => {
    api.register.mockReturnValue(throwError(() => new Error('not a git repo')));
    const c = create().componentInstance;
    c.register('/code/beta');
    expect(c.actionError()).toBe('not a git repo');
    expect(c.registeringPath()).toBeNull();
  });

  it('isRegistered() reflects the registered project set', () => {
    const c = create().componentInstance;
    expect(c.isRegistered('/code/alpha')).toBe(true);
    expect(c.isRegistered('/code/beta')).toBe(false);
  });

  it('use() selects an existing project', () => {
    const c = create().componentInstance;
    c.use(project('alpha', '/code/alpha'));
    expect(store.select).toHaveBeenCalledWith('alpha');
  });

  it('remove() unregisters after confirmation and reloads', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const c = create().componentInstance;
    c.remove(project('alpha', '/code/alpha'));
    expect(api.remove).toHaveBeenCalledWith('alpha');
    expect(store.load).toHaveBeenCalled();
  });

  it('remove() does nothing when the confirmation is declined', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const c = create().componentInstance;
    c.remove(project('alpha', '/code/alpha'));
    expect(api.remove).not.toHaveBeenCalled();
  });

  it('initialize() creates the first commit and reloads the list', () => {
    const c = create().componentInstance;
    c.initialize(project('alpha', '/code/alpha', false));
    expect(api.initialize).toHaveBeenCalledWith('alpha');
    expect(store.load).toHaveBeenCalled();
    expect(c.initializingId()).toBeNull();
  });

  it('shows an "Initialize" button only for uninitialized registered projects', () => {
    store.projects.set([project('alpha', '/code/alpha', false)]);
    const fixture = create();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('No commits yet');
    expect(text).toContain('Initialize');
  });

  describe('preview recording config', () => {
    it('editPreview() prefills from the detected dev command when unset', () => {
      const c = create().componentInstance;
      const p = { ...project('alpha', '/code/alpha'), detected: { devCmd: 'pnpm dev' } };
      c.editPreview(p);
      expect(c.previewEditingId()).toBe('alpha');
      expect(c.previewCmd()).toBe('pnpm dev');
      expect(c.previewUrl()).toBe('');
    });

    it('editPreview() prefills from the saved preview when present', () => {
      const c = create().componentInstance;
      const p = {
        ...project('alpha', '/code/alpha'),
        preview: { cmd: 'pnpm start', url: 'http://localhost:3000' },
      };
      c.editPreview(p);
      expect(c.previewCmd()).toBe('pnpm start');
      expect(c.previewUrl()).toBe('http://localhost:3000');
    });

    it('savePreview() PATCHes the config and reloads', () => {
      const c = create().componentInstance;
      c.previewCmd.set('pnpm dev');
      c.previewUrl.set('http://localhost:4200');
      c.previewEditingId.set('alpha');
      c.savePreview(project('alpha', '/code/alpha'));
      expect(api.setPreview).toHaveBeenCalledWith('alpha', {
        cmd: 'pnpm dev',
        url: 'http://localhost:4200',
      });
      expect(store.load).toHaveBeenCalled();
      expect(c.previewEditingId()).toBeNull();
    });

    it('savePreview() does nothing when cmd or url is blank', () => {
      const c = create().componentInstance;
      c.previewCmd.set('   ');
      c.previewUrl.set('');
      c.savePreview(project('alpha', '/code/alpha'));
      expect(api.setPreview).not.toHaveBeenCalled();
    });

    it('clearPreview() PATCHes null and reloads', () => {
      const c = create().componentInstance;
      c.clearPreview(project('alpha', '/code/alpha'));
      expect(api.setPreview).toHaveBeenCalledWith('alpha', null);
      expect(store.load).toHaveBeenCalled();
    });
  });
});
