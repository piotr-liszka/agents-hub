import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { BrowseResponse, ProjectContext, ProjectDto } from '@agents-hub/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProjectsApi } from './projects.api';

describe('ProjectsApi', () => {
  let api: ProjectsApi;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(ProjectsApi);
    httpMock = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    httpMock.verify();
    TestBed.resetTestingModule();
  });

  it('browses with a path query param', () => {
    const res = { path: '/code', parent: '/', entries: [] } as BrowseResponse;
    let got: BrowseResponse | undefined;
    api.browse('/code').subscribe((r) => (got = r));

    const req = httpMock.expectOne(
      (r) => r.url === '/api/fs/browse' && r.params.get('path') === '/code',
    );
    expect(req.request.method).toBe('GET');
    req.flush(res);
    expect(got).toEqual(res);
  });

  it('browses without a path (home default)', () => {
    api.browse().subscribe();
    const req = httpMock.expectOne('/api/fs/browse');
    expect(req.request.params.has('path')).toBe(false);
    req.flush({ path: '/home', parent: '/', entries: [] });
  });

  it('POSTs to register a project', () => {
    const project = { id: 'p1', name: 'app' } as ProjectDto;
    let got: ProjectDto | undefined;
    api.register({ absPath: '/code/app' }).subscribe((r) => (got = r));

    const req = httpMock.expectOne('/api/projects');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ absPath: '/code/app' });
    req.flush(project);
    expect(got).toEqual(project);
  });

  it('DELETEs a project by id', () => {
    api.remove('p1').subscribe();
    const req = httpMock.expectOne('/api/projects/p1');
    expect(req.request.method).toBe('DELETE');
    req.flush(null);
  });

  it('POSTs to initialize a project', () => {
    const project = { id: 'p1', name: 'app', initialized: true } as ProjectDto;
    let got: ProjectDto | undefined;
    api.initialize('p1').subscribe((r) => (got = r));

    const req = httpMock.expectOne('/api/projects/p1/initialize');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({});
    req.flush(project);
    expect(got).toEqual(project);
  });

  it('GETs project context', () => {
    const ctx: ProjectContext = { skills: [{ name: 'vitest' }], specs: [] };
    let got: ProjectContext | undefined;
    api.context('p1').subscribe((r) => (got = r));

    const req = httpMock.expectOne('/api/projects/p1/context');
    expect(req.request.method).toBe('GET');
    req.flush(ctx);
    expect(got).toEqual(ctx);
  });
});
