import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import type {
  BrowseResponse,
  ProjectContext,
  ProjectDto,
  ProjectPreview,
  RegisterProjectRequest,
} from '@agents-hub/shared';

/**
 * Project mutations + filesystem browsing for the project picker. The read-only
 * `GET /api/projects` list stays on {@link CatalogService}; this owns the
 * write/browse surface so the picker page does not depend on the launch-form
 * catalog.
 */
@Injectable({ providedIn: 'root' })
export class ProjectsApi {
  private readonly http = inject(HttpClient);

  /** List the child directories of `path` (defaults to the home directory). */
  browse(path?: string): Observable<BrowseResponse> {
    let params = new HttpParams();
    if (path) {
      params = params.set('path', path);
    }
    return this.http.get<BrowseResponse>('/api/fs/browse', { params });
  }

  /** Register a local git repo by absolute path. */
  register(body: RegisterProjectRequest): Observable<ProjectDto> {
    return this.http.post<ProjectDto>('/api/projects', body);
  }

  /** Unregister (soft-delete) a project. */
  remove(id: string): Observable<void> {
    return this.http.delete<void>(`/api/projects/${encodeURIComponent(id)}`);
  }

  /** Create the repo's first commit so runs can start (idempotent). */
  initialize(id: string): Observable<ProjectDto> {
    return this.http.post<ProjectDto>(`/api/projects/${encodeURIComponent(id)}/initialize`, {});
  }

  /** Mark a project as just-opened so it sorts first in the switcher. */
  open(id: string): Observable<ProjectDto> {
    return this.http.post<ProjectDto>(`/api/projects/${encodeURIComponent(id)}/open`, {});
  }

  /** The skills and specs loaded for a project. */
  context(id: string): Observable<ProjectContext> {
    return this.http.get<ProjectContext>(`/api/projects/${encodeURIComponent(id)}/context`);
  }

  /** Set or clear a project's review-recording config (`null` clears it). */
  setPreview(id: string, preview: ProjectPreview | null): Observable<ProjectDto> {
    return this.http.patch<ProjectDto>(`/api/projects/${encodeURIComponent(id)}/preview`, {
      preview,
    });
  }
}
