import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
// Type-only import: erased at runtime so the migration CLI (which loads this
// package via a relative import without path-mapping) never resolves the alias.
import type {
  RunStatus,
  RunIsolation,
  RunCost,
  RunMode,
  RunPhase,
  TwoStepConfig,
} from '@agents-hub/shared';

/** A single invocation of an agent CLI against a project, inside a worktree. */
@Entity('runs')
export class Run extends BaseEntity {
  @Index()
  @Column({ type: 'varchar' })
  projectId!: string;

  @Index()
  @Column({ type: 'varchar' })
  backendId!: string;

  @Index()
  @Column({ type: 'varchar', default: 'queued' })
  status!: RunStatus;

  /** How the run was kicked off (manual, scheduled, workflow, ...). */
  @Column({ type: 'varchar', default: 'manual' })
  trigger!: string;

  @Column({ type: 'text' })
  prompt!: string;

  @Column({ type: 'varchar', nullable: true })
  model!: string | null;

  @Column({ type: 'varchar', nullable: true })
  permissionMode!: string | null;

  /** Session id reported by / injected into the CLI, for resume. */
  @Column({ type: 'varchar', nullable: true })
  sessionId!: string | null;

  @Column({ type: 'simple-json', nullable: true })
  isolation!: RunIsolation | null;

  @Column({ type: 'simple-json', nullable: true })
  cost!: RunCost | null;

  /** Final assistant text / human-readable outcome summary. */
  @Column({ type: 'text', nullable: true })
  summary!: string | null;

  @Column({ type: 'text', nullable: true })
  error!: string | null;

  /** For multi-agent workflows: the run that spawned this one. */
  @Column({ type: 'varchar', nullable: true })
  parentRunId!: string | null;

  /** The schedule that spawned this run (null for manual/webhook runs). */
  @Index()
  @Column({ type: 'varchar', nullable: true })
  scheduleId!: string | null;

  /** The workflow run that spawned this run (null for standalone runs). */
  @Index()
  @Column({ type: 'varchar', nullable: true })
  workflowRunId!: string | null;

  /** The workflow step key this run fulfills (null for standalone runs). */
  @Column({ type: 'varchar', nullable: true })
  stepKey!: string | null;

  // --- Two-step workflow (plan → approve → implement) --------------------

  /** Run structure: a single invocation, or a plan→approve→implement run. */
  @Column({ type: 'varchar', default: 'single' })
  mode!: RunMode;

  /** Which phase a two-step run is in / last ran (null for single runs). */
  @Column({ type: 'varchar', nullable: true })
  phase!: RunPhase | null;

  /** The spec produced by the plan phase, surfaced at the approval gate. */
  @Column({ type: 'text', nullable: true })
  spec!: string | null;

  /** Both phases' resolved backend/model/permission, captured at launch. */
  @Column({ type: 'simple-json', nullable: true })
  twoStep!: TwoStepConfig | null;

  @Column({ type: 'datetime', nullable: true })
  startedAt!: Date | null;

  @Column({ type: 'datetime', nullable: true })
  endedAt!: Date | null;
}
