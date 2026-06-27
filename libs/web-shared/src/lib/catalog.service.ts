import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import type { AgentBackendDto, ProjectDto } from '@agents-hub/shared';
import type { PermissionProfileDto } from './permission-profile.dto';

/**
 * Shared read-only catalog lookups (projects, backends, permission profiles)
 * used by the runs / schedules / workflows launch forms. Owning these here
 * decouples those features from each other and from RunsService.
 */
@Injectable({ providedIn: 'root' })
export class CatalogService {
  private readonly http = inject(HttpClient);

  projects(): Observable<ProjectDto[]> {
    return this.http.get<ProjectDto[]>('/api/projects');
  }

  backends(): Observable<AgentBackendDto[]> {
    return this.http.get<AgentBackendDto[]>('/api/backends');
  }

  permissionProfiles(): Observable<PermissionProfileDto[]> {
    return this.http.get<PermissionProfileDto[]>('/api/permission-profiles');
  }
}
