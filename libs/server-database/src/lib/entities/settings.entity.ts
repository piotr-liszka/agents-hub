import { Column, Entity } from 'typeorm';
import { BaseEntity } from './base.entity';
// Type-only import: erased at runtime so the migration CLI (which loads this
// package via a relative import without path-mapping) never resolves the alias.
// The runtime values below (GUEST_SETTINGS_ID, DEFAULT_DENY_GLOBS,
// DEFAULT_MERGE_GATE) intentionally stay here — they are values, not types.
import type { IsolationMode, MergeGate } from '@agents-hub/shared';

/** The id of the single guest settings row (no auth → one local identity). */
export const GUEST_SETTINGS_ID = 'guest';

/** Default deny globs: lockfiles + CI config are never auto-mergeable. */
export const DEFAULT_DENY_GLOBS = ['**/package-lock.json', '**/pnpm-lock.yaml', '**/.github/**'];

/** Default merge gate (tests off; lockfile/CI deny globs on). */
export const DEFAULT_MERGE_GATE: MergeGate = {
  runTests: false,
  denyGlobs: DEFAULT_DENY_GLOBS,
};

/**
 * TypeORM may surface `numeric` columns as strings; coerce to a JS number on
 * read so `maxCostUsd` is usable in arithmetic without surprises.
 */
const numericTransformer = {
  to: (value: number | null): number | null => value,
  from: (value: string | number | null): number | null => (value == null ? null : Number(value)),
};

/** Singleton settings row for the guest user. */
@Entity('settings')
export class Settings extends BaseEntity {
  @Column({ type: 'varchar', nullable: true })
  defaultBackendId!: string | null;

  @Column({ type: 'varchar' })
  worktreesRoot!: string;

  @Column({ type: 'varchar' })
  runsRoot!: string;

  @Column({ type: 'simple-json', default: () => "'[]'" })
  projectRoots!: string[];

  @Column({ type: 'varchar', default: 'safe-edit' })
  defaultPermissionProfile!: string;

  // --- Two-step workflow: per-step defaults ------------------------------
  // The plan step (writes a spec) and the implement step (writes code + tests)
  // each pick their own backend ("account") + model. A null id/model falls back
  // to `defaultBackendId` / the backend's own `defaultModel` at launch time.

  /** Backend used for the plan + spec step (null → defaultBackendId). */
  @Column({ type: 'varchar', nullable: true })
  planBackendId!: string | null;

  /** Model for the plan + spec step (null → the backend's defaultModel). */
  @Column({ type: 'varchar', nullable: true })
  planModel!: string | null;

  /** Permission profile applied to the plan + spec step. */
  @Column({ type: 'varchar', default: 'safe-edit' })
  planPermissionProfile!: string;

  /** Backend used for the implement + test step (null → defaultBackendId). */
  @Column({ type: 'varchar', nullable: true })
  implementBackendId!: string | null;

  /** Model for the implement + test step (null → the backend's defaultModel). */
  @Column({ type: 'varchar', nullable: true })
  implementModel!: string | null;

  /** Permission profile applied to the implement + test step. */
  @Column({ type: 'varchar', default: 'safe-edit' })
  implementPermissionProfile!: string;

  @Column({ type: 'int', default: 3 })
  concurrencyLimit!: number;

  @Column({ type: 'varchar', default: 'system' })
  theme!: string;

  // --- Phase 5: safety caps + gates + isolation --------------------------

  /** Max wall-clock seconds before a run is force-cancelled (default 1800). */
  @Column({ type: 'int', default: 1800 })
  maxWallClockSec!: number;

  /** Max cumulative USD cost before a run is cancelled (default 5). */
  @Column({ type: 'numeric', precision: 12, scale: 4, default: 5, transformer: numericTransformer })
  maxCostUsd!: number;

  /** Merge gate evaluated on approve before merging the worktree. */
  @Column({ type: 'simple-json', default: () => `'${JSON.stringify(DEFAULT_MERGE_GATE)}'` })
  mergeGate!: MergeGate;

  /** Where runs execute by default: host git worktree, or Docker container. */
  @Column({ type: 'varchar', default: 'worktree' })
  isolationMode!: IsolationMode;
}
