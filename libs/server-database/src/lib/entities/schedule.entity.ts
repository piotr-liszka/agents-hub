import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
// Type-only import: erased at runtime so the migration CLI (which loads this
// package via a relative import without path-mapping) never resolves the alias.
import type { ScheduleOverlapPolicy, ScheduleSpec } from '@agents-hub/shared';

/** A cron-style recurring run definition. */
@Entity('schedules')
export class Schedule extends BaseEntity {
  /** Human-friendly display name. */
  @Column({ type: 'varchar' })
  name!: string;

  /** Whether the cron job is registered + allowed to fire. */
  @Index()
  @Column({ type: 'boolean', default: true })
  enabled!: boolean;

  /** Standard 5- or 6-field cron expression. */
  @Column({ type: 'varchar' })
  cron!: string;

  /** IANA timezone the cron expression is evaluated in. */
  @Column({ type: 'varchar', default: 'UTC' })
  timezone!: string;

  /** The inline run spec used to build the launch dto when this fires. */
  @Column({ type: 'simple-json', default: () => "'{}'" })
  spec!: ScheduleSpec;

  /** Behaviour when firing while a prior spawned run is still active. */
  @Column({ type: 'varchar', default: 'skip' })
  overlapPolicy!: ScheduleOverlapPolicy;

  /** When this schedule last fired (launched or attempted a run). */
  @Column({ type: 'datetime', nullable: true })
  lastRunAt!: Date | null;

  /** The id of the most recent run this schedule launched. */
  @Column({ type: 'varchar', nullable: true })
  lastRunId!: string | null;

  /** Next computed fire time (kept in sync by the scheduler). */
  @Column({ type: 'datetime', nullable: true })
  nextRunAt!: Date | null;
}
