import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpClient } from '@angular/common/http';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import type { HealthResponse, SettingsDto } from '@agents-hub/shared';
import { ProjectStore, SettingsService, StatsService, pollWhile } from '@agents-hub/web-shared';
import type { StatsDto } from '@agents-hub/web-shared';
import { AhUiIcon, AhUiProjectIcon } from '@agents-hub/web-ui';
import { WorkspaceSidebar } from './workspace-sidebar';

type StatusKind = 'running' | 'paused' | 'offline';

@Component({
  selector: 'ah-root',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, AhUiIcon, AhUiProjectIcon, WorkspaceSidebar],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly statsApi = inject(StatsService);
  private readonly settingsApi = inject(SettingsService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly store = inject(ProjectStore);

  readonly health = signal<HealthResponse | null>(null);
  readonly offline = signal(false);
  readonly stats = signal<StatsDto | null>(null);
  readonly settings = signal<SettingsDto | null>(null);

  /** Cosmetic: freezes card animations (no backend pause exists). */
  readonly paused = signal(false);
  /** Project switcher dropdown open state. */
  readonly repoMenu = signal(false);

  readonly spent = computed(() => this.stats()?.totalCostUsd ?? 0);
  readonly cap = computed(() => this.settings()?.maxCostUsd ?? 0);
  readonly budgetPct = computed(() => {
    const cap = this.cap();
    return cap > 0 ? Math.min(100, (this.spent() / cap) * 100) : 0;
  });

  readonly statusKind = computed<StatusKind>(() => {
    if (this.paused()) {
      return 'paused';
    }
    return this.offline() ? 'offline' : 'running';
  });
  readonly statusLabel = computed(() => {
    const kind = this.statusKind();
    return kind === 'paused' ? 'Paused' : kind === 'offline' ? 'Offline' : 'Running';
  });

  ngOnInit(): void {
    this.store.load();
    this.refreshHealth();
    this.refreshStats();
    this.settingsApi.getSettings().subscribe({
      next: (s) => this.settings.set(s),
      error: () => undefined,
    });
    // Keep the status pill + spend meter live.
    pollWhile(10_000)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.refreshHealth();
        this.refreshStats();
      });
  }

  private refreshHealth(): void {
    this.http.get<HealthResponse>('/api/health').subscribe({
      next: (h) => {
        this.health.set(h);
        this.offline.set(false);
      },
      error: () => this.offline.set(true),
    });
  }

  private refreshStats(): void {
    this.statsApi.stats().subscribe({
      next: (s) => this.stats.set(s),
      error: () => undefined,
    });
  }

  toggleMenu(): void {
    this.repoMenu.update((o) => !o);
  }
  closeMenu(): void {
    this.repoMenu.set(false);
  }
  switchProject(id: string): void {
    this.store.select(id);
    this.closeMenu();
  }
  togglePause(): void {
    this.paused.update((p) => !p);
  }

  formatUsd(n: number): string {
    return `$${n.toFixed(2)}`;
  }
}
