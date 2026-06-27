import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { SettingsDto } from '@agents-hub/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SettingsService } from './settings.service';

const SETTINGS: SettingsDto = {
  id: 'singleton',
  defaultBackendId: 'b1',
  worktreesRoot: '/tmp/worktrees',
  runsRoot: '/tmp/runs',
  projectRoots: ['/home/dev'],
  defaultPermissionProfile: 'default',
  planBackendId: null,
  planModel: null,
  planPermissionProfile: 'safe-edit',
  implementBackendId: null,
  implementModel: null,
  implementPermissionProfile: 'safe-edit',
  concurrencyLimit: 4,
  theme: 'dark',
  maxWallClockSec: 3600,
  maxCostUsd: 5,
  mergeGate: { runTests: false, denyGlobs: [] },
  isolationMode: 'worktree',
  createdAt: '2026-06-24T12:00:00.000Z',
  updatedAt: '2026-06-24T12:00:00.000Z',
};

describe('SettingsService', () => {
  let service: SettingsService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(SettingsService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('GETs /api/settings and returns the body', () => {
    let result: SettingsDto | undefined;
    service.getSettings().subscribe((r) => (result = r));

    const req = httpMock.expectOne('/api/settings');
    expect(req.request.method).toBe('GET');
    req.flush(SETTINGS);

    expect(result).toEqual(SETTINGS);
  });

  it('PATCHes /api/settings with the partial body and returns the updated row', () => {
    const patch: Partial<SettingsDto> = { theme: 'light', concurrencyLimit: 8 };
    const updated: SettingsDto = { ...SETTINGS, ...patch };
    let result: SettingsDto | undefined;
    service.patchSettings(patch).subscribe((r) => (result = r));

    const req = httpMock.expectOne('/api/settings');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual(patch);
    req.flush(updated);

    expect(result).toEqual(updated);
  });
});
