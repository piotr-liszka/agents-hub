import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import type { SettingsDto } from '@agents-hub/shared';

/**
 * App settings read/write (`GET`/`PATCH /api/settings`). App-wide concern used
 * by the settings feature, so it lives in the util layer to keep feature libs
 * decoupled.
 */
@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly http = inject(HttpClient);

  getSettings(): Observable<SettingsDto> {
    return this.http.get<SettingsDto>('/api/settings');
  }

  patchSettings(body: Partial<SettingsDto>): Observable<SettingsDto> {
    return this.http.patch<SettingsDto>('/api/settings', body);
  }
}
