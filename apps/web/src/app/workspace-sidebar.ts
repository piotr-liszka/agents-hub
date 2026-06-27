import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { CatalogService, ProjectsApi, apiErrorMessage } from '@agents-hub/web-shared';
import { AhUiAvatar, AhUiIcon } from '@agents-hub/web-ui';
import type { AgentBackendDto, ProjectSkill, ProjectSpec } from '@agents-hub/shared';

/** Spec-status keyword → accent colour for the status dot. */
const SPEC_COLOR: Record<string, string> = {
  enriching: 'var(--violet-400)',
  survey: 'var(--warning)',
  approval: 'var(--brand)',
  approve: 'var(--brand)',
  building: 'var(--c-build)',
  review: 'var(--info)',
  revising: 'var(--info)',
  merged: 'var(--success)',
  done: 'var(--success)',
};

/** A backend, projected as a sidebar "agent". */
interface AgentRow {
  seed: string;
  initials: string;
  name: string;
  role: string;
  active: boolean;
}

/**
 * Per-project workspace rail: the Agents (configured backends), and the Skills
 * & Specs loaded for the current project, plus the connected models/accounts.
 * Switching the current project re-fetches the project context.
 */
@Component({
  selector: 'ah-workspace-sidebar',
  imports: [AhUiIcon, AhUiAvatar],
  templateUrl: './workspace-sidebar.html',
  styleUrl: './workspace-sidebar.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceSidebar {
  private readonly catalog = inject(CatalogService);
  private readonly projectsApi = inject(ProjectsApi);

  /** The current project id; null when none is selected. */
  readonly projectId = input<string | null>(null);

  readonly backends = signal<AgentBackendDto[]>([]);
  readonly skills = signal<ProjectSkill[]>([]);
  readonly specs = signal<ProjectSpec[]>([]);
  readonly contextError = signal<string | null>(null);

  /** Backends projected as agent rows (enabled ones lead). */
  readonly agents = computed<AgentRow[]>(() =>
    this.backends().map((b) => ({
      seed: b.kind,
      initials: initials(b.label),
      name: b.label,
      role: b.defaultModel ?? b.kind,
      active: b.enabled,
    })),
  );

  constructor() {
    this.catalog.backends().subscribe({
      next: (b) => this.backends.set(b),
      error: () => this.backends.set([]),
    });

    // Re-fetch the project's skills & specs whenever the current project changes.
    effect(() => {
      const id = this.projectId();
      this.skills.set([]);
      this.specs.set([]);
      this.contextError.set(null);
      if (!id) {
        return;
      }
      this.projectsApi.context(id).subscribe({
        next: (ctx) => {
          this.skills.set(ctx.skills);
          this.specs.set(ctx.specs);
        },
        error: (e) => this.contextError.set(apiErrorMessage(e)),
      });
    });
  }

  specColor(status: string | null): string {
    return (status && SPEC_COLOR[status.toLowerCase()]) || 'var(--text-subtle)';
  }
}

function initials(label: string): string {
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  return label.slice(0, 2).toUpperCase();
}
