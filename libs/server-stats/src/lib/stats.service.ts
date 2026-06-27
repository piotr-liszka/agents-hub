import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AgentBackend, Run, type RunStatus } from '@agents-hub/server-database';

/** Aggregate run statistics for the dashboard. */
export interface Stats {
  totalRuns: number;
  byStatus: Record<RunStatus, number>;
  totalCostUsd: number;
  last7dRuns: number;
  costByBackendKind: Record<string, number>;
  avgDurationMs: number | null;
}

const ALL_STATUSES: RunStatus[] = [
  'queued',
  'running',
  'awaiting_plan_approval',
  'awaiting_review',
  'succeeded',
  'failed',
  'cancelled',
  'rejected',
];

@Injectable()
export class StatsService {
  constructor(
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    @InjectRepository(AgentBackend) private readonly backends: Repository<AgentBackend>,
  ) {}

  async get(): Promise<Stats> {
    // byStatus + total via a single group-by.
    const byStatus = ALL_STATUSES.reduce<Record<RunStatus, number>>(
      (acc, s) => {
        acc[s] = 0;
        return acc;
      },
      {} as Record<RunStatus, number>,
    );
    const statusRows = await this.runs
      .createQueryBuilder('r')
      .select('r.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('r.status')
      .getRawMany<{ status: RunStatus; count: string }>();
    let totalRuns = 0;
    for (const row of statusRows) {
      const n = Number(row.count);
      totalRuns += n;
      if (row.status in byStatus) {
        byStatus[row.status] = n;
      }
    }

    // Total cost (sum of the JSON `usd` field).
    const costRow = await this.runs
      .createQueryBuilder('r')
      .select("COALESCE(SUM(json_extract(r.cost, '$.usd')), 0)", 'sum')
      .getRawOne<{ sum: string }>();
    const totalCostUsd = Number(costRow?.sum ?? 0);

    // Runs created in the last 7 days.
    const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const last7dRuns = await this.runs
      .createQueryBuilder('r')
      .where('r.createdAt >= :since', { since })
      .getCount();

    // Cost grouped by backend kind (join backends).
    const backendRows = await this.runs
      .createQueryBuilder('r')
      .innerJoin(AgentBackend, 'b', 'b.id = r.backendId')
      .select('b.kind', 'kind')
      .addSelect("COALESCE(SUM(json_extract(r.cost, '$.usd')), 0)", 'sum')
      .groupBy('b.kind')
      .getRawMany<{ kind: string; sum: string }>();
    const costByBackendKind: Record<string, number> = {};
    for (const row of backendRows) {
      costByBackendKind[row.kind] = Number(row.sum);
    }

    // Average duration of runs that have both start + end timestamps (ms).
    const durRow = await this.runs
      .createQueryBuilder('r')
      .select('AVG((julianday(r.endedAt) - julianday(r.startedAt)) * 86400000)', 'avg')
      .where('r.startedAt IS NOT NULL')
      .andWhere('r.endedAt IS NOT NULL')
      .getRawOne<{ avg: string | null }>();
    const avgDurationMs = durRow?.avg != null ? Math.round(Number(durRow.avg)) : null;

    return {
      totalRuns,
      byStatus,
      totalCostUsd,
      last7dRuns,
      costByBackendKind,
      avgDurationMs,
    };
  }
}
