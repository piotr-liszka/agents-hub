import { Column, Entity } from 'typeorm';
import { BaseEntity } from './base.entity';
// Type-only import: erased at runtime so the migration CLI (which loads this
// package via a relative import without path-mapping) never resolves the alias.
import type { WorkflowKind, WorkflowConfig } from '@agents-hub/shared';

/** A reusable multi-agent workflow template. */
@Entity('workflows')
export class Workflow extends BaseEntity {
  @Column({ type: 'varchar' })
  name!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  /** Orchestration kind: 'sequential' | 'fan_out' | 'cross_repo'. */
  @Column({ type: 'varchar' })
  kind!: WorkflowKind;

  /** Backend used when a step/config omits an explicit backendId. */
  @Column({ type: 'varchar', nullable: true })
  defaultBackendId!: string | null;

  /** Max simultaneously-running step runs for fan_out / cross_repo. */
  @Column({ type: 'int', default: 3 })
  concurrencyLimit!: number;

  /** Kind-specific configuration (see *Config interfaces above). */
  @Column({ type: 'simple-json', default: () => "'{}'" })
  config!: WorkflowConfig;
}
