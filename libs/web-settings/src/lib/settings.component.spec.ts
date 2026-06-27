import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { CatalogService, SettingsService } from '@agents-hub/web-shared';
import type { SettingsDto } from '@agents-hub/shared';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsComponent } from './settings.component';

function settingsDto(over: Partial<SettingsDto> = {}): SettingsDto {
  return {
    id: '1',
    defaultBackendId: 'b1',
    worktreesRoot: '/wt',
    runsRoot: '/runs',
    projectRoots: ['/code/a'],
    defaultPermissionProfile: 'safe-edit',
    planBackendId: null,
    planModel: null,
    planPermissionProfile: 'safe-edit',
    implementBackendId: null,
    implementModel: null,
    implementPermissionProfile: 'safe-edit',
    concurrencyLimit: 3,
    theme: 'dark',
    maxWallClockSec: 600,
    maxCostUsd: 5,
    mergeGate: { runTests: false, denyGlobs: [] },
    isolationMode: 'worktree',
    createdAt: '2026-06-24T00:00:00Z',
    updatedAt: '2026-06-24T00:00:00Z',
    ...over,
  };
}

describe('SettingsComponent', () => {
  let settings: {
    getSettings: ReturnType<typeof vi.fn>;
    patchSettings: ReturnType<typeof vi.fn>;
  };
  let catalog: {
    backends: ReturnType<typeof vi.fn>;
    permissionProfiles: ReturnType<typeof vi.fn>;
  };

  function create() {
    const fixture = TestBed.createComponent(SettingsComponent);
    fixture.detectChanges();
    return fixture;
  }

  beforeEach(async () => {
    settings = {
      getSettings: vi.fn().mockReturnValue(of(settingsDto())),
      patchSettings: vi.fn().mockReturnValue(of(settingsDto())),
    };
    catalog = {
      backends: vi
        .fn()
        .mockReturnValue(of([{ id: 'b1', kind: 'claude', label: 'Claude', defaultModel: 'opus' }])),
      permissionProfiles: vi
        .fn()
        .mockReturnValue(
          of([{ id: 'pp1', name: 'safe-edit', label: 'Safe edit', permissionMode: 'acceptEdits' }]),
        ),
    };

    await TestBed.configureTestingModule({
      imports: [SettingsComponent],
      providers: [
        provideRouter([]),
        { provide: SettingsService, useValue: settings },
        { provide: CatalogService, useValue: catalog },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('hydrates both step forms, falling back to the default backend', () => {
    const c = create().componentInstance;
    // plan/implement backends fall back to defaultBackendId when unset.
    expect(c.planBackendId()).toBe('b1');
    expect(c.implementBackendId()).toBe('b1');
    expect(c.planModel()).toBe('');
    expect(c.implementModel()).toBe('');
    expect(c.planPermissionProfile()).toBe('safe-edit');
    expect(c.implementPermissionProfile()).toBe('safe-edit');
    expect(c.maxCostUsd()).toBe(5);
    expect(c.worktreesRoot()).toBe('/wt');
    expect(c.loading()).toBe(false);
  });

  it('uses explicit per-step fields when present', () => {
    settings.getSettings.mockReturnValue(
      of(
        settingsDto({
          planBackendId: 'b2',
          planModel: 'opus',
          implementBackendId: 'b3',
          implementModel: 'sonnet',
          implementPermissionProfile: 'trusted',
        }),
      ),
    );
    const c = create().componentInstance;
    expect(c.planBackendId()).toBe('b2');
    expect(c.planModel()).toBe('opus');
    expect(c.implementBackendId()).toBe('b3');
    expect(c.implementModel()).toBe('sonnet');
    expect(c.implementPermissionProfile()).toBe('trusted');
  });

  it('is invalid when a required path is blank or a step has no account', () => {
    const c = create().componentInstance;
    expect(c.valid()).toBe(true);
    c.worktreesRoot.set('   ');
    expect(c.valid()).toBe(false);
    c.worktreesRoot.set('/wt');
    c.implementBackendId.set('');
    expect(c.valid()).toBe(false);
  });

  it('saves the per-step body (empty model → null) plus the coherent fallbacks', () => {
    const c = create().componentInstance;
    c.planModel.set('opus');
    c.isolationMode.set('docker');
    c.save();
    expect(settings.patchSettings).toHaveBeenCalledWith({
      planBackendId: 'b1',
      planModel: 'opus',
      planPermissionProfile: 'safe-edit',
      implementBackendId: 'b1',
      implementModel: null,
      implementPermissionProfile: 'safe-edit',
      defaultBackendId: 'b1',
      defaultPermissionProfile: 'safe-edit',
      maxCostUsd: 5,
      maxWallClockSec: 600,
      concurrencyLimit: 3,
      isolationMode: 'docker',
      worktreesRoot: '/wt',
      runsRoot: '/runs',
    });
    expect(c.saved()).toBe(true);
  });

  it('does not save when invalid', () => {
    const c = create().componentInstance;
    c.runsRoot.set('');
    c.save();
    expect(settings.patchSettings).not.toHaveBeenCalled();
  });

  it('surfaces a save error', () => {
    settings.patchSettings.mockReturnValue(throwError(() => new Error('nope')));
    const c = create().componentInstance;
    c.save();
    expect(c.saveError()).toBe('nope');
    expect(c.saved()).toBe(false);
  });
});
