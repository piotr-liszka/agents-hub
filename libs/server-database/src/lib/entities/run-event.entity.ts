import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from './base.entity';

/**
 * TypeORM surfaces `bigint` columns as STRINGS to avoid precision loss. Coerce
 * to a JS number on read so `ts` is a real number (mirrors the
 * `numericTransformer` used for `numeric` columns in settings.entity.ts). Safe
 * here: ms-epoch timestamps are well within Number.MAX_SAFE_INTEGER.
 */
const bigintNumberTransformer = {
  to: (value: number | null): number | null => value,
  from: (value: string | number | null): number | null => (value == null ? null : Number(value)),
};

/**
 * A single normalized {@link AgentEvent} persisted for a run, in stream order.
 *
 * `payload` holds the full AgentEvent (the shared discriminated union); `type`
 * mirrors its `kind` and `seq`/`ts` are denormalized for cheap ordered reads.
 * The composite (runId, seq) index backs the incremental `?afterSeq=` fetch.
 */
@Index('IDX_run_events_run_seq', ['runId', 'seq'])
@Entity('run_events')
export class RunEvent extends BaseEntity {
  @Index()
  @Column({ type: 'varchar' })
  runId!: string;

  /** Monotonic per-run sequence number (starts at 0). */
  @Column({ type: 'int' })
  seq!: number;

  /** Event wall-clock time, ms since epoch. */
  @Column({ type: 'bigint', transformer: bigintNumberTransformer })
  ts!: number;

  /** The event's discriminant (mirrors payload.kind). */
  @Column({ type: 'varchar' })
  type!: string;

  /** The full normalized AgentEvent. */
  @Column({ type: 'simple-json' })
  payload!: unknown;
}
