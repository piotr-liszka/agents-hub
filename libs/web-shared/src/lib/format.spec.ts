import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatCost, formatDuration, relativeTime, statusBadgeClass } from './format';

describe('statusBadgeClass', () => {
  it.each([
    // accent (running-ish)
    ['running', 'accent'],
    ['awaiting_review', 'accent'],
    // muted (queued / pending / skipped)
    ['queued', 'muted'],
    ['pending', 'muted'],
    ['skipped', 'muted'],
    // ok (success)
    ['succeeded', 'ok'],
    // err (failure)
    ['failed', 'err'],
    ['cancelled', 'err'],
    ['rejected', 'err'],
  ])('maps %s -> %s', (status, expected) => {
    expect(statusBadgeClass(status)).toBe(expected);
  });

  it('falls back to muted for an unknown status', () => {
    expect(statusBadgeClass('totally-unknown')).toBe('muted');
  });

  it('falls back to muted for the empty string', () => {
    expect(statusBadgeClass('')).toBe('muted');
  });
});

describe('relativeTime', () => {
  // A fixed "now" so relative deltas are deterministic.
  const NOW = new Date('2026-06-24T12:00:00.000Z');

  afterEach(() => {
    vi.useRealTimers();
  });

  const at = (offsetMs: number): string => new Date(NOW.getTime() + offsetMs).toISOString();

  describe('past', () => {
    it.each([
      [-12 * 1000, '12s ago'],
      [-3 * 60 * 1000, '3m ago'],
      [-5 * 60 * 60 * 1000, '5h ago'],
      [-2 * 24 * 60 * 60 * 1000, '2d ago'],
    ])('formats a %dms offset as "%s"', (offset, expected) => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      expect(relativeTime(at(offset))).toBe(expected);
    });

    it('rounds down to whole units (90s -> "1m ago")', () => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      expect(relativeTime(at(-90 * 1000))).toBe('1m ago');
    });
  });

  describe('future', () => {
    it.each([
      [30 * 1000, 'in 30s'],
      [2 * 60 * 1000, 'in 2m'],
      [2 * 60 * 60 * 1000, 'in 2h'],
      [5 * 24 * 60 * 60 * 1000, 'in 5d'],
    ])('formats a +%dms offset as "%s"', (offset, expected) => {
      vi.useFakeTimers();
      vi.setSystemTime(NOW);
      expect(relativeTime(at(offset))).toBe(expected);
    });
  });

  it.each([[null], [undefined], ['']])('returns "—" for %s', (value) => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    expect(relativeTime(value)).toBe('—');
  });

  it('returns "—" for an unparseable date', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    expect(relativeTime('not-a-date')).toBe('—');
  });
});

describe('formatCost', () => {
  it.each([[null], [undefined]])('returns "—" for %s', (value) => {
    expect(formatCost(value)).toBe('—');
  });

  it('uses 4 decimal places below $0.01', () => {
    expect(formatCost(0.001234)).toBe('$0.0012');
  });

  it('uses 3 decimal places at or above $0.01', () => {
    expect(formatCost(0.01)).toBe('$0.010');
    expect(formatCost(1.2345)).toBe('$1.234');
  });

  it('formats zero with 4 decimals (below the threshold)', () => {
    expect(formatCost(0)).toBe('$0.0000');
  });
});

describe('formatDuration', () => {
  it.each([
    [null, '2026-06-24T12:00:01.000Z'],
    ['2026-06-24T12:00:00.000Z', null],
    [undefined, undefined],
  ])('returns "—" when start=%s / end=%s is missing', (start, end) => {
    expect(formatDuration(start, end)).toBe('—');
  });

  it('returns "—" for a negative duration (end before start)', () => {
    expect(formatDuration('2026-06-24T12:00:10.000Z', '2026-06-24T12:00:00.000Z')).toBe('—');
  });

  it('formats sub-minute durations as "Ns"', () => {
    expect(formatDuration('2026-06-24T12:00:00.000Z', '2026-06-24T12:00:45.000Z')).toBe('45s');
  });

  it('formats minute-plus durations as "Nm Ns"', () => {
    expect(formatDuration('2026-06-24T12:00:00.000Z', '2026-06-24T12:02:05.000Z')).toBe('2m 5s');
  });

  it('returns "—" for unparseable timestamps (NaN ms)', () => {
    expect(formatDuration('nope', '2026-06-24T12:00:00.000Z')).toBe('—');
  });
});
