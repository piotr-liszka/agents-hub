import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  CatalogService,
  ProjectsApi,
  ProjectStore,
  RunsService,
  SettingsService,
  apiErrorMessage,
  pollWhile,
  type LaunchRunRequest,
  type PermissionProfileDto,
  type RunListItem,
} from '@agents-hub/web-shared';
import type { AgentBackendDto, SettingsDto } from '@agents-hub/shared';
import { AhUiIcon } from '@agents-hub/web-ui';
import { TaskCardComponent } from './task-card.component';
import { categoryOf, CATEGORY_RANK, type RunCategory } from './run-view';

interface FilterSeg {
  id: 'all' | RunCategory;
  label: string;
}

const FILTERS: FilterSeg[] = [
  { id: 'all', label: 'All' },
  { id: 'review', label: 'Needs you' },
  { id: 'working', label: 'Working' },
  { id: 'done', label: 'Done' },
];

/**
 * The queue: a prompt composer that launches runs into the current project,
 * then every run as a card, ordered by lifecycle (decisions first, then
 * working, then done).
 */
@Component({
  selector: 'ah-dashboard',
  imports: [FormsModule, RouterLink, AhUiIcon, TaskCardComponent],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardComponent implements OnInit {
  private readonly runs = inject(RunsService);
  private readonly catalog = inject(CatalogService);
  private readonly settingsApi = inject(SettingsService);
  private readonly projectsApi = inject(ProjectsApi);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly store = inject(ProjectStore);

  readonly filters = FILTERS;

  readonly backends = signal<AgentBackendDto[]>([]);
  readonly profiles = signal<PermissionProfileDto[]>([]);
  readonly settings = signal<SettingsDto | null>(null);

  // Composer.
  readonly draft = signal('');
  readonly backendId = signal('');
  /** Two-step (plan → approve → implement) is the default; off = one-shot run. */
  readonly twoStep = signal(true);
  /** True once the user has picked an agent, so defaults stop overriding it. */
  private backendTouched = false;
  readonly modelMenu = signal(false);
  readonly launching = signal(false);
  readonly launchError = signal<string | null>(null);

  // Project initialization (first commit) for repos with an unborn HEAD.
  readonly initializing = signal(false);
  readonly initError = signal<string | null>(null);
  /**
   * The current project needs a first commit before any run can start. Only an
   * explicit `false` counts — a missing flag (unknown state) must not nag.
   */
  readonly needsInit = computed(() => this.store.current()?.initialized === false);

  // Stream.
  readonly items = signal<RunListItem[]>([]);
  readonly loading = signal(false);
  readonly loadError = signal<string | null>(null);
  readonly filter = signal<'all' | RunCategory>('all');

  readonly selectedBackend = computed(() => this.backends().find((b) => b.id === this.backendId()));
  readonly enabledBackends = computed(() => this.backends().filter((b) => b.enabled));

  /** Profile id resolved from the settings default profile name. */
  private readonly defaultProfileId = computed(() => {
    const name = this.settings()?.defaultPermissionProfile;
    return name ? (this.profiles().find((p) => p.name === name)?.id ?? null) : null;
  });

  readonly ordered = computed(() =>
    [...this.items()].sort(
      (a, b) => CATEGORY_RANK[categoryOf(a.status)] - CATEGORY_RANK[categoryOf(b.status)],
    ),
  );
  readonly view = computed(() => {
    const f = this.filter();
    const list = this.ordered();
    return f === 'all' ? list : list.filter((r) => categoryOf(r.status) === f);
  });
  readonly needsCount = computed(
    () => this.items().filter((r) => categoryOf(r.status) === 'review').length,
  );

  readonly canLaunch = computed(
    () =>
      this.draft().trim().length > 0 &&
      !!this.store.current() &&
      !this.needsInit() &&
      !!this.backendId() &&
      !this.launching(),
  );

  constructor() {
    // Refetch the queue whenever the current project changes.
    effect(() => {
      const id = this.store.current()?.id;
      this.refresh(id);
    });
  }

  ngOnInit(): void {
    this.catalog.backends().subscribe({
      next: (b) => {
        this.backends.set(b);
        this.applyDefaultBackend();
      },
      error: () => undefined,
    });
    this.catalog.permissionProfiles().subscribe({
      next: (p) => this.profiles.set(p),
      error: () => undefined,
    });
    this.settingsApi.getSettings().subscribe({
      next: (s) => {
        this.settings.set(s);
        this.applyDefaultBackend();
      },
      error: () => undefined,
    });

    // Poll the queue while any run is active.
    pollWhile(5000, () => this.items().some((r) => categoryOf(r.status) === 'working'))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.refresh(this.store.current()?.id));
  }

  /**
   * Preselect the configured default agent, falling back to the first enabled
   * one. Re-applied as backends/settings arrive (order-independent) until the
   * user picks an agent themselves.
   */
  private applyDefaultBackend(): void {
    if (this.backendTouched) {
      return;
    }
    // The composer kicks off the plan step, so prefer the configured plan agent.
    const s = this.settings();
    const preferred =
      s?.planBackendId ?? s?.defaultBackendId ?? this.enabledBackends()[0]?.id ?? '';
    if (preferred) {
      this.backendId.set(preferred);
    }
  }

  refresh(projectId: string | undefined = this.store.current()?.id): void {
    if (!projectId) {
      this.items.set([]);
      return;
    }
    this.loading.set(true);
    this.loadError.set(null);
    this.runs.list({ projectId, limit: 50 }).subscribe({
      next: (res) => {
        this.items.set(res.items);
        this.loading.set(false);
      },
      error: (e) => {
        this.loadError.set(apiErrorMessage(e));
        this.loading.set(false);
      },
    });
  }

  selectBackend(id: string): void {
    this.backendTouched = true;
    this.backendId.set(id);
    this.modelMenu.set(false);
  }

  /** Create the current project's first commit, then refresh its `initialized` flag. */
  initialize(): void {
    const project = this.store.current();
    if (!project || this.initializing()) {
      return;
    }
    this.initializing.set(true);
    this.initError.set(null);
    this.projectsApi.initialize(project.id).subscribe({
      next: () => {
        this.store.load();
        this.initializing.set(false);
      },
      error: (e) => {
        this.initError.set(apiErrorMessage(e));
        this.initializing.set(false);
      },
    });
  }

  launch(): void {
    const project = this.store.current();
    if (!this.canLaunch() || !project) {
      return;
    }
    this.launching.set(true);
    this.launchError.set(null);
    const body: LaunchRunRequest = {
      projectId: project.id,
      backendId: this.backendId(),
      prompt: this.draft().trim(),
      mode: this.twoStep() ? 'two_step' : 'single',
    };
    // For a single run the composer applies the model + default profile. For a
    // two-step run each phase's model/permission comes from Settings, and the
    // composer's agent is the plan phase's backend.
    if (!this.twoStep()) {
      const model = this.selectedBackend()?.defaultModel ?? undefined;
      const profileId = this.defaultProfileId() ?? undefined;
      if (model) {
        body.model = model;
      }
      if (profileId) {
        body.permissionProfileId = profileId;
      }
    }
    this.runs.launch(body).subscribe({
      next: () => {
        this.draft.set('');
        this.launching.set(false);
        this.refresh(project.id);
      },
      error: (e) => {
        this.launchError.set(apiErrorMessage(e));
        this.launching.set(false);
      },
    });
  }

  segCount(id: 'all' | RunCategory): number {
    return id === 'review' ? this.needsCount() : 0;
  }
}
