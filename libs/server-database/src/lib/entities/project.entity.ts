import { Column, DeleteDateColumn, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
// Type-only import: erased at runtime so the migration CLI (which loads this
// package via a relative import without path-mapping) never resolves the alias.
import type { ProjectDetected, ProjectPreview } from '@agents-hub/shared';

/** A registered local git repository the hub can run agents against. */
@Entity('projects')
export class Project extends BaseEntity {
  @Column({ type: 'varchar' })
  name!: string;

  @Index({ unique: true })
  @Column({ type: 'varchar' })
  absPath!: string;

  @Column({ type: 'varchar', nullable: true })
  defaultBranch!: string | null;

  @Column({ type: 'simple-json', default: () => "'[]'" })
  tags!: string[];

  @Column({ type: 'simple-json', default: () => "'{}'" })
  detected!: ProjectDetected;

  /** Recipe for recording review demos (dev command + URL), or null. */
  @Column({ type: 'simple-json', nullable: true })
  preview!: ProjectPreview | null;

  @Column({ type: 'boolean', default: true })
  enabled!: boolean;

  @Column({ type: 'datetime', nullable: true })
  lastRunAt!: Date | null;

  /** When the project was last selected as the current one (drives recency order). */
  @Column({ type: 'datetime', nullable: true })
  lastOpenedAt!: Date | null;

  @DeleteDateColumn({ type: 'datetime' })
  deletedAt!: Date | null;
}
