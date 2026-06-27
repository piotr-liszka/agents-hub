import { Injectable, computed, inject, signal } from '@angular/core';
import type { ProjectDto } from '@agents-hub/shared';
import { apiErrorMessage } from './api-error';
import { CatalogService } from './catalog.service';
import { ProjectsApi } from './projects.api';

const STORAGE_KEY = 'ah.currentProjectId';

function readStored(): string | null {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

function persist(id: string | null): void {
  try {
    if (id) {
      globalThis.localStorage?.setItem(STORAGE_KEY, id);
    } else {
      globalThis.localStorage?.removeItem(STORAGE_KEY);
    }
  } catch {
    /* storage unavailable (private mode / SSR) — selection is in-memory only */
  }
}

/**
 * App-wide "current project" state. A project IS the repo the orchestrator runs
 * against: switching it swaps the dashboard stream and the sidebar's
 * agents / skills / specs. The selection is persisted to localStorage so it
 * survives reloads. Provided in root and shared by the topbar switcher, the
 * sidebar, the dashboard, and the project picker.
 */
@Injectable({ providedIn: 'root' })
export class ProjectStore {
  private readonly catalog = inject(CatalogService);
  private readonly api = inject(ProjectsApi);

  /** All registered, enabled projects (newest list from the API). */
  readonly projects = signal<ProjectDto[]>([]);
  /** The selected project id, or null before one is chosen. */
  readonly currentId = signal<string | null>(readStored());
  readonly loaded = signal(false);
  readonly error = signal<string | null>(null);

  /** The resolved current project — the selection, else the first project. */
  readonly current = computed<ProjectDto | null>(() => {
    const list = this.projects();
    const id = this.currentId();
    return list.find((p) => p.id === id) ?? list[0] ?? null;
  });

  /**
   * Projects ordered by most-recently-opened first (never-opened last,
   * tie-broken by name). Drives the topbar switcher; the project picker page
   * keeps the API's name order.
   */
  readonly recentProjects = computed<ProjectDto[]>(() =>
    [...this.projects()].sort((a, b) => {
      const at = a.lastOpenedAt ? Date.parse(a.lastOpenedAt) : -Infinity;
      const bt = b.lastOpenedAt ? Date.parse(b.lastOpenedAt) : -Infinity;
      return bt - at || a.name.localeCompare(b.name);
    }),
  );

  /** Fetch the project list and reconcile the persisted selection. */
  load(): void {
    this.error.set(null);
    this.catalog.projects().subscribe({
      next: (projects) => {
        this.projects.set(projects);
        const id = this.currentId();
        if (id && !projects.some((p) => p.id === id)) {
          // Persisted project is gone — fall back to the first available.
          this.select(projects[0]?.id ?? null);
        }
        this.loaded.set(true);
      },
      error: (e) => {
        this.error.set(apiErrorMessage(e));
        this.loaded.set(true);
      },
    });
  }

  /** Select (and persist) the current project. */
  select(id: string | null): void {
    this.currentId.set(id);
    persist(id);
    if (id) {
      this.touchOpened(id);
    }
  }

  /**
   * Record (server-side) that a project was just opened, and optimistically
   * float it to the top of {@link recentProjects} so the switcher reorders
   * instantly. Best-effort: ordering is cosmetic, so failures are swallowed.
   */
  private touchOpened(id: string): void {
    const now = new Date().toISOString();
    this.projects.update((list) =>
      list.map((p) => (p.id === id ? { ...p, lastOpenedAt: now } : p)),
    );
    this.api.open(id).subscribe({ error: () => undefined });
  }

  /** Replace the project list (after a register / unregister) and reconcile. */
  setProjects(projects: ProjectDto[]): void {
    this.projects.set(projects);
    const id = this.currentId();
    if (id && !projects.some((p) => p.id === id)) {
      this.select(projects[0]?.id ?? null);
    }
  }
}
