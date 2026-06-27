import { BeforeInsert, CreateDateColumn, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { ulid } from 'ulid';

/** Base for all entities: ULID string PK + UTC timestamps. */
export abstract class BaseEntity {
  @PrimaryColumn({ type: 'varchar', length: 26 })
  id!: string;

  @CreateDateColumn({ type: 'datetime' })
  createdAt!: Date;

  @UpdateDateColumn({ type: 'datetime' })
  updatedAt!: Date;

  @BeforeInsert()
  protected assignId(): void {
    if (!this.id) {
      this.id = ulid();
    }
  }
}
