import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
// Type-only import: erased at runtime so the migration CLI (which loads this
// package via a relative import without path-mapping) never resolves the alias.
import type {
  WorkflowRunStatus,
  WorkflowRunInput,
  WorkflowContext,
  WorkflowReviewWorktree,
} from '@agents-hub/shared';

/** A single instance/execution of a {@link Workflow} template. */
@Entity('workflow_runs')
export class WorkflowRun extends BaseEntity {
  @Index()
  @Column({ type: 'varchar' })
  workflowId!: string;

  @Index()
  @Column({ type: 'varchar', default: 'running' })
  status!: WorkflowRunStatus;

  /** The launch input ({ prompt?, projectId? }). */
  @Column({ type: 'simple-json', default: () => "'{}'" })
  input!: WorkflowRunInput;

  /** Convenience copy of input.projectId for filtering. */
  @Column({ type: 'varchar', nullable: true })
  projectId!: string | null;

  /** Accumulated step outputs threaded into later prompts. */
  @Column({ type: 'simple-json', default: () => "'{}'" })
  context!: WorkflowContext;

  /** The worktree offered for workflow-level review (sequential/fan_out). */
  @Column({ type: 'simple-json', nullable: true })
  reviewWorktree!: WorkflowReviewWorktree | null;

  @Column({ type: 'text', nullable: true })
  error!: string | null;

  @Column({ type: 'datetime', nullable: true })
  startedAt!: Date | null;

  @Column({ type: 'datetime', nullable: true })
  endedAt!: Date | null;
}
