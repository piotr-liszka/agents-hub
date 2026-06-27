import { BaseEntity } from './base.entity';

/** A concrete subclass exposing the protected `@BeforeInsert` hook. */
class TestEntity extends BaseEntity {
  /** Call the protected lifecycle hook directly from the test. */
  run(): void {
    (this as unknown as { assignId(): void }).assignId();
  }
}

/**
 * Unit tests for {@link BaseEntity}'s ULID `@BeforeInsert` hook. We call the
 * lifecycle method directly rather than going through TypeORM.
 */
describe('BaseEntity.assignId (@BeforeInsert)', () => {
  it('assigns a 26-char ULID when the id is absent', () => {
    const e = new TestEntity();
    expect(e.id).toBeUndefined();

    e.run();

    expect(typeof e.id).toBe('string');
    expect(e.id).toHaveLength(26); // ULID canonical length
    // Crockford base32 alphabet (no I, L, O, U).
    expect(e.id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('does not overwrite an id that is already set', () => {
    const e = new TestEntity();
    e.id = 'EXISTING_ID_0000000000000';

    e.run();

    expect(e.id).toBe('EXISTING_ID_0000000000000');
  });

  it('mints distinct ids across separate inserts', () => {
    const a = new TestEntity();
    const b = new TestEntity();

    a.run();
    b.run();

    expect(a.id).not.toBe(b.id);
  });
});
