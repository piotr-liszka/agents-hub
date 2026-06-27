import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';

/**
 * A named, reusable permission preset selectable when launching a run.
 *
 * `permissionMode` is the raw value handed to the adapter (e.g. for claude:
 * 'plan' | 'default' | 'acceptEdits'); `allowEdits` is a UI/intent hint that
 * the profile is expected to mutate the worktree. Profiles are seeded as
 * presets (read-only / safe-edit / trusted) and upserted by `name`.
 */
@Entity('permission_profiles')
export class PermissionProfile extends BaseEntity {
  /** Stable slug, unique; used for idempotent upsert and references. */
  @Index({ unique: true })
  @Column({ type: 'varchar' })
  name!: string;

  /** Human-friendly display name. */
  @Column({ type: 'varchar' })
  label!: string;

  /** Raw permission mode passed to the adapter (claude: plan/default/acceptEdits). */
  @Column({ type: 'varchar' })
  permissionMode!: string;

  /** Intent hint: whether the profile is expected to edit the worktree. */
  @Column({ type: 'boolean', default: false })
  allowEdits!: boolean;

  /**
   * Tool names the agent is allowed to use (CLI-specific syntax, e.g. claude's
   * `Bash(git *)` / `Edit` / `Read`). Threaded to the adapter as an allow-list.
   * Empty = adapter default (no explicit allow-list).
   */
  @Column({ type: 'simple-json', default: () => "'[]'" })
  allowTools!: string[];

  /**
   * Tool names the agent is denied. Threaded to the adapter as a deny-list.
   * Empty = no explicit deny-list.
   */
  @Column({ type: 'simple-json', default: () => "'[]'" })
  denyTools!: string[];

  @Column({ type: 'text', nullable: true })
  description!: string | null;
}
