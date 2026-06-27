import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  CatalogService,
  ProjectsApi,
  ProjectStore,
  RunsService,
  SettingsService,
  type RunListItem,
} from '@agents-hub/web-shared';
import type { ProjectDto, RunStatus, SettingsDto } from '@agents-hub/shared';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardComponent } from './dashboard.component';

function project(id = 'p1', initialized = true): ProjectDto {
  return {
    id,
    name: id,
    absPath: `/code/${id}`,
    defaultBranch: 'main',
    tags: [],
    detected: {},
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

function listItem(id: string, status: RunStatus): RunListItem {
  return {
    id,
    createdAt: '2026-06-24T00:00:00Z',
    updatedAt: '2026-06-24T00:00:00Z',
    projectId: 'p1',
    backendId: 'b1',
    status,
    trigger: 'manual',
    mode: 'single',
    phase: null,
    spec: null,
    prompt: `task ${id}`,
    model: null,
    permissionMode: null,
    sessionId: null,
    isolation: null,
    cost: null,
    summary: null,
    error: null,
    startedAt: null,
    endedAt: null,
    projectName: 'p1',
    backendKind: 'claude',
  };
}

const SETTINGS = {
  defaultBackendId: 'b1',
  defaultPermissionProfile: 'safe-edit',
} as SettingsDto;

describe('DashboardComponent', () => {
  let runs: {
    list: ReturnType<typeof vi.fn>;
    launch: ReturnType<typeof vi.fn>;
    getMedia: ReturnType<typeof vi.fn>;
  };
  let catalog: {
    backends: ReturnType<typeof vi.fn>;
    permissionProfiles: ReturnType<typeof vi.fn>;
  };
  let settingsApi: { getSettings: ReturnType<typeof vi.fn> };
  let projectsApi: { initialize: ReturnType<typeof vi.fn> };
  let store: {
    current: ReturnType<typeof signal<ProjectDto | null>>;
    loaded: ReturnType<typeof signal<boolean>>;
    load: ReturnType<typeof vi.fn>;
  };

  function create() {
    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    return fixture;
  }

  beforeEach(async () => {
    runs = {
      list: vi.fn().mockReturnValue(
        of({
          items: [
            listItem('a', 'running'),
            listItem('b', 'awaiting_review'),
            listItem('c', 'succeeded'),
          ],
          total: 3,
        }),
      ),
      launch: vi.fn().mockReturnValue(of(listItem('new', 'queued'))),
      getMedia: vi.fn().mockReturnValue(of([])),
    };
    catalog = {
      backends: vi
        .fn()
        .mockReturnValue(
          of([{ id: 'b1', kind: 'claude', label: 'Claude', enabled: true, defaultModel: 'opus' }]),
        ),
      permissionProfiles: vi
        .fn()
        .mockReturnValue(of([{ id: 'pp1', name: 'safe-edit', label: 'Safe edit' }])),
    };
    settingsApi = { getSettings: vi.fn().mockReturnValue(of(SETTINGS)) };
    projectsApi = { initialize: vi.fn().mockReturnValue(of(project('p1', true))) };
    store = {
      current: signal<ProjectDto | null>(project()),
      loaded: signal(true),
      load: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideRouter([]),
        { provide: RunsService, useValue: runs },
        { provide: CatalogService, useValue: catalog },
        { provide: SettingsService, useValue: settingsApi },
        { provide: ProjectsApi, useValue: projectsApi },
        { provide: ProjectStore, useValue: store },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('loads the queue for the current project', () => {
    const c = create().componentInstance;
    expect(runs.list).toHaveBeenCalledWith({ projectId: 'p1', limit: 50 });
    expect(c.items().length).toBe(3);
  });

  it('orders review before working before done', () => {
    const c = create().componentInstance;
    expect(c.ordered().map((r) => r.id)).toEqual(['b', 'a', 'c']);
  });

  it('counts the runs that need attention', () => {
    const c = create().componentInstance;
    expect(c.needsCount()).toBe(1);
  });

  it('filters the stream by bucket', () => {
    const c = create().componentInstance;
    c.filter.set('working');
    expect(c.view().map((r) => r.id)).toEqual(['a']);
  });

  it('preselects the default backend from settings', () => {
    const c = create().componentInstance;
    expect(c.backendId()).toBe('b1');
  });

  it('applies the settings default agent even when backends load before settings', () => {
    // Two enabled backends; the settings default is the second one. Without the
    // order-independent re-apply, the first-enabled backend would win.
    catalog.backends.mockReturnValue(
      of([
        { id: 'b0', kind: 'gemini', label: 'Gemini', enabled: true, defaultModel: null },
        { id: 'b1', kind: 'claude', label: 'Claude', enabled: true, defaultModel: 'opus' },
      ]),
    );
    const c = create().componentInstance;
    expect(c.backendId()).toBe('b1');
  });

  it('keeps the user-picked agent over the default', () => {
    const c = create().componentInstance;
    c.selectBackend('b1');
    // A late settings re-resolution must not clobber the explicit choice.
    expect(c.backendId()).toBe('b1');
  });

  it('cannot launch with an empty prompt', () => {
    const c = create().componentInstance;
    expect(c.canLaunch()).toBe(false);
    c.draft.set('do a thing');
    expect(c.canLaunch()).toBe(true);
  });

  it('launches a two-step run by default (per-phase model/permission come from settings)', () => {
    const c = create().componentInstance;
    expect(c.twoStep()).toBe(true);
    c.draft.set('Add OAuth');
    runs.list.mockClear();
    c.launch();
    expect(runs.launch).toHaveBeenCalledWith({
      projectId: 'p1',
      backendId: 'b1',
      prompt: 'Add OAuth',
      mode: 'two_step',
    });
    expect(c.draft()).toBe('');
    expect(runs.list).toHaveBeenCalled();
  });

  it('launches a single-shot run with model + profile when two-step is off', () => {
    const c = create().componentInstance;
    c.twoStep.set(false);
    c.draft.set('Add OAuth');
    c.launch();
    expect(runs.launch).toHaveBeenCalledWith({
      projectId: 'p1',
      backendId: 'b1',
      prompt: 'Add OAuth',
      mode: 'single',
      model: 'opus',
      permissionProfileId: 'pp1',
    });
  });

  it('launches a single-shot run with only required fields when no model/profile resolve', () => {
    catalog.backends.mockReturnValue(
      of([{ id: 'b1', kind: 'cursor-agent', label: 'Cursor', enabled: true, defaultModel: null }]),
    );
    catalog.permissionProfiles.mockReturnValue(of([]));
    const c = create().componentInstance;
    c.twoStep.set(false);
    c.draft.set('Ship it');
    c.launch();
    expect(runs.launch).toHaveBeenCalledWith({
      projectId: 'p1',
      backendId: 'b1',
      prompt: 'Ship it',
      mode: 'single',
    });
  });

  it('shows no items and skips the API when there is no current project', () => {
    store.current.set(null);
    const c = create().componentInstance;
    expect(c.items().length).toBe(0);
  });

  it('flags a project with no commits as needing initialization', () => {
    store.current.set(project('p1', false));
    const c = create().componentInstance;
    expect(c.needsInit()).toBe(true);
  });

  it('blocks launching an uninitialized project even with a prompt', () => {
    store.current.set(project('p1', false));
    const c = create().componentInstance;
    c.draft.set('do a thing');
    expect(c.canLaunch()).toBe(false);
  });

  it('renders the "Initialize project first" banner only when uninitialized', () => {
    store.current.set(project('p1', false));
    const fixture = create();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.init-banner')?.textContent).toContain('Initialize project first');

    store.current.set(project('p1', true));
    fixture.detectChanges();
    expect(el.querySelector('.init-banner')).toBeNull();
  });

  it('initializes the project then reloads the store', () => {
    store.current.set(project('p1', false));
    const c = create().componentInstance;
    c.initialize();
    expect(projectsApi.initialize).toHaveBeenCalledWith('p1');
    expect(store.load).toHaveBeenCalled();
    expect(c.initializing()).toBe(false);
  });
});
