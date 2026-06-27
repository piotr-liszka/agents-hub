import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { AgentBackendDto, ProjectDto } from '@agents-hub/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CatalogService } from './catalog.service';
import type { PermissionProfileDto } from './permission-profile.dto';

describe('CatalogService', () => {
  let service: CatalogService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(CatalogService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('GETs /api/projects and returns the body', () => {
    const projects = [{ id: 'p1', name: 'Demo' }] as ProjectDto[];
    let result: ProjectDto[] | undefined;
    service.projects().subscribe((r) => (result = r));

    const req = httpMock.expectOne('/api/projects');
    expect(req.request.method).toBe('GET');
    req.flush(projects);

    expect(result).toEqual(projects);
  });

  it('GETs /api/backends and returns the body', () => {
    const backends = [{ id: 'b1', kind: 'claude' }] as AgentBackendDto[];
    let result: AgentBackendDto[] | undefined;
    service.backends().subscribe((r) => (result = r));

    const req = httpMock.expectOne('/api/backends');
    expect(req.request.method).toBe('GET');
    req.flush(backends);

    expect(result).toEqual(backends);
  });

  it('GETs /api/permission-profiles and returns the body', () => {
    const profiles: PermissionProfileDto[] = [
      {
        id: 'pp1',
        name: 'default',
        label: 'Default',
        permissionMode: 'ask',
        allowEdits: true,
        description: null,
      },
    ];
    let result: PermissionProfileDto[] | undefined;
    service.permissionProfiles().subscribe((r) => (result = r));

    const req = httpMock.expectOne('/api/permission-profiles');
    expect(req.request.method).toBe('GET');
    req.flush(profiles);

    expect(result).toEqual(profiles);
  });
});
