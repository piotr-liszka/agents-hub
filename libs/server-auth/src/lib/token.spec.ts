import { describe, expect, it } from 'vitest';
import { tokenMatches } from './token';

describe('tokenMatches', () => {
  it('returns true for an exact match', () => {
    expect(tokenMatches('s3cret-value', 's3cret-value')).toBe(true);
  });

  it('returns false for a wrong token', () => {
    expect(tokenMatches('not-it', 's3cret-value')).toBe(false);
  });

  it('returns false for a prefix or a longer value (no early accept)', () => {
    expect(tokenMatches('s3cret-valu', 's3cret-value')).toBe(false);
    expect(tokenMatches('s3cret-valuee', 's3cret-value')).toBe(false);
  });

  it('returns false for empty, missing, or non-string provided values', () => {
    expect(tokenMatches('', 's3cret-value')).toBe(false);
    expect(tokenMatches(undefined, 's3cret-value')).toBe(false);
    expect(tokenMatches(null, 's3cret-value')).toBe(false);
    expect(tokenMatches(42, 's3cret-value')).toBe(false);
    // A duplicated header arrives as an array — must not match.
    expect(tokenMatches(['s3cret-value'], 's3cret-value')).toBe(false);
  });
});
