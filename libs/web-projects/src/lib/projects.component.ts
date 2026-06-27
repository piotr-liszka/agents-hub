import {
  ChangeDetectionStrategy,
  Component,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ProjectsApi, ProjectStore, apiErrorMessage } from '@agents-hub/web-shared';
import { AhUiEmptyState, AhUiErrorState, AhUiIcon, AhUiProjectIcon } from '@agents-hub/web-ui';
import type { FsEntry, ProjectDto } from '@agents-hub/shared';

/**
 * Project picker page: browse the local filesystem to register a repo, manage
 * the registered projects, and choose which one is current. A project IS the
 * repo the orchestrator runs against, so selecting one here swaps the whole
 * workspace (dashboard stream + sidebar).
 */
@Component({
  selector: 'ah-projects',
  imports: [FormsModule, RouterLink, AhUiIcon, AhUiProjectIcon, AhUiEmptyState, AhUiErrorState],
  templateUrl: './projects.component.html',
  styleUrl: './projects.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProjectsComponent implements OnInit {
  private readonly api = inject(ProjectsApi);
  protected readonly store = inject(ProjectStore);

  // Filesystem browser state.
  readonly path = signal('');
  readonly parent = signal<string | null>(null);
  readonly entries = signal<FsEntry[]>([]);
  readonly browsing = signal(false);
  readonly browseError = signal<string | null>(null);
  readonly pathDraft = signal('');

  // Mutation state.
  readonly registeringPath = signal<string | null>(null);
  readonly removingId = signal<string | null>(null);
  readonly initializingId = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);

  // Preview-recording editor state (one project's form open at a time).
  readonly previewEditingId = signal<string | null>(null);
  readonly previewCmd = signal('');
  readonly previewUrl = signal('');
  readonly savingPreviewId = signal<string | null>(null);

  /** Absolute paths already registered, for the "Added" affordance. */
  private readonly registeredPaths = computed(
    () => new Set(this.store.projects().map((p) => p.absPath)),
  );

  ngOnInit(): void {
    if (!this.store.loaded()) {
      this.store.load();
    }
    this.browse();
  }

  isRegistered(absPath: string): boolean {
    return this.registeredPaths().has(absPath);
  }

  /** List the child directories of `target` (home directory when omitted). */
  browse(target?: string): void {
    this.browsing.set(true);
    this.browseError.set(null);
    this.api.browse(target).subscribe({
      next: (res) => {
        this.path.set(res.path);
        this.pathDraft.set(res.path);
        this.parent.set(res.parent);
        this.entries.set(res.entries);
        this.browsing.set(false);
      },
      error: (e) => {
        this.browseError.set(apiErrorMessage(e));
        this.browsing.set(false);
      },
    });
  }

  open(entry: FsEntry): void {
    this.browse(entry.absPath);
  }

  goUp(): void {
    const parent = this.parent();
    if (parent) {
      this.browse(parent);
    }
  }

  /** Jump to a typed absolute path. */
  goToDraft(): void {
    const draft = this.pathDraft().trim();
    if (draft) {
      this.browse(draft);
    }
  }

  /** Register a directory as a project, then select it. */
  register(absPath: string): void {
    if (this.registeringPath()) {
      return;
    }
    this.registeringPath.set(absPath);
    this.actionError.set(null);
    this.api.register({ absPath }).subscribe({
      next: (project) => {
        this.store.select(project.id);
        this.store.load();
        this.registeringPath.set(null);
      },
      error: (e) => {
        this.actionError.set(apiErrorMessage(e));
        this.registeringPath.set(null);
      },
    });
  }

  /** Use (select) an already-registered project as the current one. */
  use(project: ProjectDto): void {
    this.store.select(project.id);
  }

  /** Create a project's first commit so runs can start, then refresh the list. */
  initialize(project: ProjectDto): void {
    if (this.initializingId()) {
      return;
    }
    this.initializingId.set(project.id);
    this.actionError.set(null);
    this.api.initialize(project.id).subscribe({
      next: () => {
        this.store.load();
        this.initializingId.set(null);
      },
      error: (e) => {
        this.actionError.set(apiErrorMessage(e));
        this.initializingId.set(null);
      },
    });
  }

  /** Unregister a project after confirmation. */
  remove(project: ProjectDto): void {
    if (this.removingId()) {
      return;
    }
    if (!confirm(`Unregister "${project.name}"? This does not delete any files.`)) {
      return;
    }
    this.removingId.set(project.id);
    this.actionError.set(null);
    this.api.remove(project.id).subscribe({
      next: () => {
        this.store.load();
        this.removingId.set(null);
      },
      error: (e) => {
        this.actionError.set(apiErrorMessage(e));
        this.removingId.set(null);
      },
    });
  }

  frameworks(project: ProjectDto): string {
    return project.detected.frameworks?.join(' · ') ?? '';
  }

  /** Open the preview-recording editor, prefilling from the saved config or a
   * detected dev command. */
  editPreview(project: ProjectDto): void {
    this.previewEditingId.set(project.id);
    this.previewCmd.set(project.preview?.cmd ?? project.detected.devCmd ?? '');
    this.previewUrl.set(project.preview?.url ?? '');
  }

  cancelPreview(): void {
    this.previewEditingId.set(null);
  }

  /** Persist the preview config (dev command + URL) for review recordings. */
  savePreview(project: ProjectDto): void {
    const cmd = this.previewCmd().trim();
    const url = this.previewUrl().trim();
    if (!cmd || !url || this.savingPreviewId()) {
      return;
    }
    this.savingPreviewId.set(project.id);
    this.actionError.set(null);
    this.api.setPreview(project.id, { cmd, url }).subscribe({
      next: () => {
        this.store.load();
        this.savingPreviewId.set(null);
        this.previewEditingId.set(null);
      },
      error: (e) => {
        this.actionError.set(apiErrorMessage(e));
        this.savingPreviewId.set(null);
      },
    });
  }

  /** Clear a project's preview config (disables auto-recording). */
  clearPreview(project: ProjectDto): void {
    if (this.savingPreviewId()) {
      return;
    }
    this.savingPreviewId.set(project.id);
    this.actionError.set(null);
    this.api.setPreview(project.id, null).subscribe({
      next: () => {
        this.store.load();
        this.savingPreviewId.set(null);
        this.previewEditingId.set(null);
      },
      error: (e) => {
        this.actionError.set(apiErrorMessage(e));
        this.savingPreviewId.set(null);
      },
    });
  }
}
