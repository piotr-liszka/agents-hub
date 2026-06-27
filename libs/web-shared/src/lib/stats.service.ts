import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import type { StatsDto } from './run.dto';

/**
 * Aggregate dashboard stats (`GET /api/stats`). App-wide read-only concern, so
 * it lives in the util layer rather than being owned by a feature lib.
 */
@Injectable({ providedIn: 'root' })
export class StatsService {
  private readonly http = inject(HttpClient);

  stats(): Observable<StatsDto> {
    return this.http.get<StatsDto>('/api/stats');
  }
}
