import { TestBed } from '@angular/core/testing';
import type { ProjectDto } from '@agents-hub/shared';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogService } from './catalog.service';
import { ProjectStore } from './project-store';
import { ProjectsApi } from './projects.api';

const STORAGE_KEY = 'ah.currentProjectId';

function project(id: string, name = id, lastOpenedAt: string | null = null): ProjectDto {
  return {
    id,
    name,
    absPath: `/code/${name}`,
    defaultBranch: 'main',
    tags: [],
    detected: {},
    enabled: true,
    preview: null,
    lastRunAt: null,
    lastOpenedAt,
    createdAt: '2026-06-24T00:00:00Z',
    updatedAt: '2026-06-24T00:00:00Z',
    hasFavicon: false,
    initialized: true,
  };
}

describe('ProjectStore', () => {
  let catalog: { projects: ReturnType<typeof vi.fn> };
  let api: { open: ReturnType<typeof vi.fn> };

  function make(projects = [project('a'), project('b')]): ProjectStore {
    catalog = { projects: vi.fn().mockReturnValue(of(projects)) };
    api = { open: vi.fn().mockReturnValue(of(project('a'))) };
    TestBed.configureTestingModule({
      providers: [
        { provide: CatalogService, useValue: catalog },
        { provide: ProjectsApi, useValue: api },
      ],
    });
    return TestBed.inject(ProjectStore);
  }

  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('loads projects and resolves the first as current when nothing is stored', () => {
    const store = make();
    store.load();
    expect(store.projects().length).toBe(2);
    expect(store.current()?.id).toBe('a');
    expect(store.loaded()).toBe(true);
  });

  it('restores the persisted selection when it still exists', () => {
    localStorage.setItem(STORAGE_KEY, 'b');
    const store = make();
    store.load();
    expect(store.current()?.id).toBe('b');
  });

  it('falls back to the first project (and re-persists) when the stored id is gone', () => {
    localStorage.setItem(STORAGE_KEY, 'zzz');
    const store = make();
    store.load();
    expect(store.current()?.id).toBe('a');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('a');
  });

  it('select() updates the current project and persists it', () => {
    const store = make();
    store.load();
    store.select('b');
    expect(store.current()?.id).toBe('b');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('b');
  });

  it('select() touches the server and optimistically floats the project to the top', () => {
    const store = make();
    store.load();
    store.select('b');
    expect(api.open).toHaveBeenCalledWith('b');
    // 'b' now has a lastOpenedAt timestamp; 'a' is still null.
    expect(store.projects().find((p) => p.id === 'b')?.lastOpenedAt).not.toBeNull();
    expect(store.recentProjects()[0].id).toBe('b');
  });

  it('select(null) clears the selection without touching the server', () => {
    const store = make();
    store.load();
    store.select(null);
    expect(api.open).not.toHaveBeenCalled();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('recentProjects orders by last-opened (recent first, never-opened last, name tiebreak)', () => {
    const store = make([
      project('a', 'a', null),
      project('b', 'b', '2026-06-20T00:00:00Z'),
      project('c', 'c', '2026-06-25T00:00:00Z'),
      project('d', 'd', null),
    ]);
    store.load();
    expect(store.recentProjects().map((p) => p.id)).toEqual(['c', 'b', 'a', 'd']);
  });

  it('select() ordering survives a best-effort server failure', () => {
    const store = make();
    api.open.mockReturnValue(throwError(() => new Error('offline')));
    store.load();
    expect(() => store.select('b')).not.toThrow();
    expect(store.recentProjects()[0].id).toBe('b');
  });

  it('captures a load error and still marks loaded', () => {
    catalog = { projects: vi.fn().mockReturnValue(throwError(() => new Error('boom'))) };
    api = { open: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        { provide: CatalogService, useValue: catalog },
        { provide: ProjectsApi, useValue: api },
      ],
    });
    const store = TestBed.inject(ProjectStore);
    store.load();
    expect(store.error()).toBe('boom');
    expect(store.loaded()).toBe(true);
  });

  it('setProjects reconciles a now-missing current selection', () => {
    const store = make();
    store.load();
    store.select('b');
    store.setProjects([project('a')]);
    expect(store.current()?.id).toBe('a');
    expect(localStorage.getItem(STORAGE_KEY)).toBe('a');
  });
});
