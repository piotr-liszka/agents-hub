import { Subscription } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pollWhile } from './poll';

/**
 * Override `document.hidden` (a read-only accessor in jsdom) and fire a
 * `visibilitychange` event, mimicking a tab being backgrounded / restored.
 */
function setHidden(hidden: boolean): void {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('pollWhile', () => {
  let sub: Subscription | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    setHidden(false);
  });

  afterEach(() => {
    sub?.unsubscribe();
    sub = undefined;
    vi.useRealTimers();
    // Restore default visibility for the next spec.
    setHidden(false);
  });

  it('does not emit on subscribe (like a bare interval)', () => {
    const seen = vi.fn();
    sub = pollWhile(1000).subscribe(seen);
    expect(seen).not.toHaveBeenCalled();
  });

  it('emits once per interval while the tab is visible', () => {
    const seen = vi.fn();
    sub = pollWhile(1000).subscribe(seen);

    vi.advanceTimersByTime(1000);
    expect(seen).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(2000);
    expect(seen).toHaveBeenCalledTimes(3);
  });

  it('pauses emissions while the tab is hidden', () => {
    const seen = vi.fn();
    sub = pollWhile(1000).subscribe(seen);

    setHidden(true);
    vi.advanceTimersByTime(5000);
    expect(seen).not.toHaveBeenCalled();
  });

  it('fires promptly on re-show via the visibilitychange stream', () => {
    const seen = vi.fn();
    sub = pollWhile(10_000).subscribe(seen);

    setHidden(true);
    vi.advanceTimersByTime(10_000); // ticked, but gated out while hidden
    expect(seen).not.toHaveBeenCalled();

    // Becoming visible dispatches visibilitychange -> emits immediately,
    // without waiting another full interval.
    setHidden(false);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('resumes interval emissions after re-show', () => {
    const seen = vi.fn();
    sub = pollWhile(1000).subscribe(seen);

    setHidden(true);
    vi.advanceTimersByTime(3000);
    setHidden(false); // prompt emit (1)
    expect(seen).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(2000); // interval resumes (2, 3)
    expect(seen).toHaveBeenCalledTimes(3);
  });

  it('respects the optional predicate gate', () => {
    const seen = vi.fn();
    let active = true;
    sub = pollWhile(1000, () => active).subscribe(seen);

    vi.advanceTimersByTime(2000);
    expect(seen).toHaveBeenCalledTimes(2);

    active = false; // gate closed -> ticks are dropped
    vi.advanceTimersByTime(5000);
    expect(seen).toHaveBeenCalledTimes(2);

    active = true; // gate reopened -> emissions resume
    vi.advanceTimersByTime(1000);
    expect(seen).toHaveBeenCalledTimes(3);
  });

  it('stops emitting after unsubscribe (teardown)', () => {
    const seen = vi.fn();
    sub = pollWhile(1000).subscribe(seen);

    vi.advanceTimersByTime(1000);
    expect(seen).toHaveBeenCalledTimes(1);

    sub.unsubscribe();
    vi.advanceTimersByTime(5000);
    expect(seen).toHaveBeenCalledTimes(1);
  });

  // P3 guard: when there is no DOM `document`, pollWhile must NOT reference it
  // (no `fromEvent(document, …)`), falling back to a plain interval instead.
  it('does not throw and still polls when `document` is absent (non-DOM)', () => {
    const realDocument = globalThis.document;
    // Simulate a non-browser environment for the duration of this spec.
    // @ts-expect-error — intentionally removing the global for the guard test.
    delete globalThis.document;

    try {
      const seen = vi.fn();
      let local: Subscription | undefined;
      expect(() => {
        local = pollWhile(1000).subscribe(seen);
      }).not.toThrow();

      vi.advanceTimersByTime(2000);
      expect(seen).toHaveBeenCalledTimes(2);
      local?.unsubscribe();
    } finally {
      globalThis.document = realDocument;
    }
  });
});
