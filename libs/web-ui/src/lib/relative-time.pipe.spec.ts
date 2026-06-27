import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RelativeTimePipe } from './relative-time.pipe';

describe('RelativeTimePipe', () => {
  const NOW = new Date('2026-06-24T12:00:00.000Z');
  let pipe: RelativeTimePipe;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    pipe = new RelativeTimePipe();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('delegates to relativeTime for a past timestamp', () => {
    const threeMinAgo = new Date(NOW.getTime() - 3 * 60 * 1000).toISOString();
    expect(pipe.transform(threeMinAgo)).toBe('3m ago');
  });

  it('delegates to relativeTime for a future timestamp', () => {
    const inTwoHours = new Date(NOW.getTime() + 2 * 60 * 60 * 1000).toISOString();
    expect(pipe.transform(inTwoHours)).toBe('in 2h');
  });

  it.each([[null], [undefined]])('returns "—" for %s', (value) => {
    expect(pipe.transform(value)).toBe('—');
  });

  it('returns "—" for an unparseable timestamp', () => {
    expect(pipe.transform('not-a-date')).toBe('—');
  });
});
