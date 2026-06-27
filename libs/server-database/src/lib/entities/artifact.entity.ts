import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
// Type-only import: erased at runtime so the migration CLI (which loads this
// package via a relative import without path-mapping) never resolves the alias.
import type { ArtifactKind } from '@agents-hub/shared';

/** A persisted output of a run: a diff patch file, a commit ref, a log, etc. */
@Entity('artifacts')
export class Artifact extends BaseEntity {
  @Index()
  @Column({ type: 'varchar' })
  runId!: string;

  @Column({ type: 'varchar' })
  kind!: ArtifactKind;

  /** Filesystem path to the artifact's content, when it is file-backed. */
  @Column({ type: 'varchar', nullable: true })
  path!: string | null;

  /** Arbitrary structured metadata (diff stats, commit sha, ...). */
  @Column({ type: 'simple-json', default: () => "'{}'" })
  meta!: Record<string, unknown>;
}
