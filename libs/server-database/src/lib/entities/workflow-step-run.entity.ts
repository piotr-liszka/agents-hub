import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
// Type-only import: erased at runtime so the migration CLI (which loads this
// package via a relative import without path-mapping) never resolves the alias.
import type { WorkflowStepStatus, WorkflowStepResult } from '@agents-hub/shared';

/** One step of a {@link WorkflowRun} (maps to at most one underlying Run). */
@Entity('workflow_step_runs')
export class WorkflowStepRun extends BaseEntity {
  @Index()
  @Column({ type: 'varchar' })
  workflowRunId!: string;

  /** Stable step key (matches the template step key / candidate / repo name). */
  @Column({ type: 'varchar' })
  key!: string;

  @Column({ type: 'varchar', nullable: true })
  label!: string | null;

  @Column({ type: 'varchar', default: 'pending' })
  status!: WorkflowStepStatus;

  /** The underlying Run id that executes this step (null until launched). */
  @Column({ type: 'varchar', nullable: true })
  runId!: string | null;

  /** Step keys this step depends on. */
  @Column({ type: 'simple-json', default: () => "'[]'" })
  dependsOn!: string[];

  /** Captured outcome (summary / lastText / diffStats / worktree). */
  @Column({ type: 'simple-json', nullable: true })
  result!: WorkflowStepResult | null;

  @Column({ type: 'datetime', nullable: true })
  startedAt!: Date | null;

  @Column({ type: 'datetime', nullable: true })
  endedAt!: Date | null;

  @Column({ type: 'text', nullable: true })
  error!: string | null;
}
