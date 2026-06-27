import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ProjectStore, SettingsService, StatsService } from '@agents-hub/web-shared';
import type { ProjectDto, SettingsDto } from '@agents-hub/shared';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './app';

function project(id = 'p1'): ProjectDto {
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
    createdAt: '',
    updatedAt: '',
    hasFavicon: false,
    initialized: true,
  };
}

describe('App', () => {
  let store: {
    current: ReturnType<typeof signal<ProjectDto | null>>;
    projects: ReturnType<typeof signal<ProjectDto[]>>;
    recentProjects: ReturnType<typeof signal<ProjectDto[]>>;
    load: ReturnType<typeof vi.fn>;
    select: ReturnType<typeof vi.fn>;
  };
  let stats: { stats: ReturnType<typeof vi.fn> };
  let settings: { getSettings: ReturnType<typeof vi.fn> };
  let httpMock: HttpTestingController;

  function create() {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    // Resolve every open probe (App health + the embedded sidebar's
    // backends/context), shaping the body per endpoint.
    httpMock
      .match(() => true)
      .forEach((req) => {
        const url = req.request.url;
        if (url.endsWith('/context')) {
          req.flush({ skills: [], specs: [] });
        } else if (url === '/api/backends') {
          req.flush([]);
        } else {
          req.flush({ status: 'ok' });
        }
      });
    return fixture;
  }

  beforeEach(async () => {
    store = {
      current: signal<ProjectDto | null>(project()),
      projects: signal<ProjectDto[]>([project()]),
      recentProjects: signal<ProjectDto[]>([project()]),
      load: vi.fn(),
      select: vi.fn(),
    };
    stats = {
      stats: vi.fn().mockReturnValue(of({ totalCostUsd: 12.4 })),
    };
    settings = {
      getSettings: vi.fn().mockReturnValue(of({ maxCostUsd: 40 } as SettingsDto)),
    };

    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ProjectStore, useValue: store },
        { provide: StatsService, useValue: stats },
        { provide: SettingsService, useValue: settings },
      ],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('loads the project store on init', () => {
    create();
    expect(store.load).toHaveBeenCalled();
  });

  it('computes the spend meter from stats vs the cost cap', () => {
    const c = create().componentInstance;
    expect(c.spent()).toBe(12.4);
    expect(c.cap()).toBe(40);
    expect(c.budgetPct()).toBeCloseTo(31, 0);
  });

  it('reports Running when healthy and Paused when paused', () => {
    const c = create().componentInstance;
    expect(c.statusKind()).toBe('running');
    expect(c.statusLabel()).toBe('Running');
    c.togglePause();
    expect(c.statusKind()).toBe('paused');
    expect(c.statusLabel()).toBe('Paused');
  });

  it('switchProject selects the project and closes the menu', () => {
    const c = create().componentInstance;
    c.toggleMenu();
    expect(c.repoMenu()).toBe(true);
    c.switchProject('p2');
    expect(store.select).toHaveBeenCalledWith('p2');
    expect(c.repoMenu()).toBe(false);
  });

  it('formats USD amounts', () => {
    const c = create().componentInstance;
    expect(c.formatUsd(12.4)).toBe('$12.40');
  });
});
