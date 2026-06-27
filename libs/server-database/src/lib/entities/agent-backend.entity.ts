import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
// Type-only import: erased at runtime so the migration CLI (which loads this
// package via a relative import without path-mapping) never resolves the alias.
import type { AgentKind, BackendCapabilities } from '@agents-hub/shared';

/** A configured agent CLI the hub can drive (claude / gemini / cursor-agent). */
@Entity('agent_backends')
export class AgentBackend extends BaseEntity {
  @Index()
  @Column({ type: 'varchar' })
  kind!: AgentKind;

  @Column({ type: 'varchar' })
  label!: string;

  @Column({ type: 'varchar' })
  binPath!: string;

  @Column({ type: 'varchar', nullable: true })
  defaultModel!: string | null;

  @Column({ type: 'boolean', default: true })
  enabled!: boolean;

  @Column({ type: 'simple-json', default: () => "'[]'" })
  extraArgs!: string[];

  @Column({ type: 'simple-json', nullable: true })
  capabilities!: BackendCapabilities | null;

  @Column({ type: 'int', default: 1 })
  concurrencyLimit!: number;
}
