import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { StatsDto } from './run.dto';
import { StatsService } from './stats.service';

describe('StatsService', () => {
  let service: StatsService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(StatsService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  it('GETs /api/stats and returns the aggregate body', () => {
    const stats: StatsDto = {
      totalRuns: 12,
      byStatus: {
        queued: 1,
        running: 2,
        awaiting_plan_approval: 0,
        awaiting_review: 0,
        succeeded: 7,
        failed: 1,
        cancelled: 1,
        rejected: 0,
      },
      totalCostUsd: 1.23,
      last7dRuns: 5,
      costByBackendKind: { claude: 1.23 },
      avgDurationMs: 4200,
    };
    let result: StatsDto | undefined;
    service.stats().subscribe((r) => (result = r));

    const req = httpMock.expectOne('/api/stats');
    expect(req.request.method).toBe('GET');
    req.flush(stats);

    expect(result).toEqual(stats);
  });
});
