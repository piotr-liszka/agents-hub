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
import { CatalogService, SettingsService, apiErrorMessage } from '@agents-hub/web-shared';
import type { PermissionProfileDto } from '@agents-hub/web-shared';
import type { AgentBackendDto, SettingsDto } from '@agents-hub/shared';
import { AhUiIcon } from '@agents-hub/web-ui';

type IsolationMode = 'worktree' | 'docker';

/**
 * Project defaults for the two-step workflow: the account (agent) + model +
 * permission posture for the **plan** step and the **implement** step, plus the
 * safety limits applied to each run. Persists to the real `/api/settings`, so it
 * drives what the composer launches. The plan agent doubles as the composer's
 * default; single-shot runs fall back to the implement permission profile.
 */
@Component({
  selector: 'ah-settings',
  imports: [FormsModule, RouterLink, AhUiIcon],
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsComponent implements OnInit {
  private readonly settingsApi = inject(SettingsService);
  private readonly catalog = inject(CatalogService);

  readonly backends = signal<AgentBackendDto[]>([]);
  readonly profiles = signal<PermissionProfileDto[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly saving = signal(false);
  readonly saved = signal(false);
  readonly saveError = signal<string | null>(null);

  // Step 1 — plan + spec.
  readonly planBackendId = signal('');
  readonly planModel = signal('');
  readonly planPermissionProfile = signal('safe-edit');
  // Step 2 — implement + test.
  readonly implementBackendId = signal('');
  readonly implementModel = signal('');
  readonly implementPermissionProfile = signal('safe-edit');
  // Guardrails.
  readonly maxCostUsd = signal(0);
  readonly maxWallClockSec = signal(0);
  readonly concurrencyLimit = signal(1);
  readonly isolationMode = signal<IsolationMode>('worktree');
  readonly worktreesRoot = signal('');
  readonly runsRoot = signal('');

  readonly planBackend = computed(() => this.backends().find((b) => b.id === this.planBackendId()));
  readonly implementBackend = computed(() =>
    this.backends().find((b) => b.id === this.implementBackendId()),
  );

  readonly valid = computed(
    () =>
      this.worktreesRoot().trim().length > 0 &&
      this.runsRoot().trim().length > 0 &&
      !!this.planBackendId() &&
      !!this.implementBackendId() &&
      Number(this.concurrencyLimit()) >= 1 &&
      Number(this.maxCostUsd()) >= 0 &&
      Number(this.maxWallClockSec()) >= 0,
  );

  ngOnInit(): void {
    this.catalog.backends().subscribe({
      next: (b) => this.backends.set(b),
      error: (e) => this.loadError.set(apiErrorMessage(e)),
    });
    this.catalog.permissionProfiles().subscribe({
      next: (p) => this.profiles.set(p),
      error: (e) => this.loadError.set(apiErrorMessage(e)),
    });
    this.settingsApi.getSettings().subscribe({
      next: (s) => {
        this.hydrate(s);
        this.loading.set(false);
      },
      error: (e) => {
        this.loadError.set(apiErrorMessage(e));
        this.loading.set(false);
      },
    });
  }

  private hydrate(s: SettingsDto): void {
    this.planBackendId.set(s.planBackendId ?? s.defaultBackendId ?? '');
    this.planModel.set(s.planModel ?? '');
    this.planPermissionProfile.set(s.planPermissionProfile ?? 'safe-edit');
    this.implementBackendId.set(s.implementBackendId ?? s.defaultBackendId ?? '');
    this.implementModel.set(s.implementModel ?? '');
    this.implementPermissionProfile.set(s.implementPermissionProfile ?? 'safe-edit');
    this.maxCostUsd.set(s.maxCostUsd ?? 0);
    this.maxWallClockSec.set(s.maxWallClockSec ?? 0);
    this.concurrencyLimit.set(s.concurrencyLimit ?? 1);
    this.isolationMode.set(s.isolationMode ?? 'worktree');
    this.worktreesRoot.set(s.worktreesRoot ?? '');
    this.runsRoot.set(s.runsRoot ?? '');
  }

  /** Clear the "saved" flag whenever a field changes. */
  touch(): void {
    if (this.saved()) {
      this.saved.set(false);
    }
  }

  save(): void {
    if (!this.valid() || this.saving()) {
      return;
    }
    this.saving.set(true);
    this.saved.set(false);
    this.saveError.set(null);

    const body: Partial<SettingsDto> = {
      planBackendId: this.planBackendId() || null,
      planModel: this.planModel().trim() || null,
      planPermissionProfile: this.planPermissionProfile(),
      implementBackendId: this.implementBackendId() || null,
      implementModel: this.implementModel().trim() || null,
      implementPermissionProfile: this.implementPermissionProfile(),
      // Keep the single-run fallback coherent: the composer's default agent is
      // the plan agent; single-shot runs use the implement permission profile.
      defaultBackendId: this.planBackendId() || null,
      defaultPermissionProfile: this.implementPermissionProfile(),
      maxCostUsd: Number(this.maxCostUsd()),
      maxWallClockSec: Number(this.maxWallClockSec()),
      concurrencyLimit: Number(this.concurrencyLimit()),
      isolationMode: this.isolationMode(),
      worktreesRoot: this.worktreesRoot().trim(),
      runsRoot: this.runsRoot().trim(),
    };

    this.settingsApi.patchSettings(body).subscribe({
      next: (s) => {
        this.hydrate(s);
        this.saving.set(false);
        this.saved.set(true);
      },
      error: (e) => {
        this.saving.set(false);
        this.saveError.set(apiErrorMessage(e));
      },
    });
  }
}
