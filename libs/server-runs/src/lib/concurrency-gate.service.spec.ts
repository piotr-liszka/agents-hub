import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConcurrencyGate } from './concurrency-gate.service';
import type { RunSupportService } from './run-support.service';

/**
 * Unit tests for the in-process top-level concurrency gate.
 *
 * The gate reads its limits LIVE from {@link RunSupportService} on each
 * admission attempt, so we drive behaviour entirely by mutating the mocked
 * `requireSettings`/`requireBackend` return values between calls.
 */
describe('ConcurrencyGate', () => {
  let gate: ConcurrencyGate;
  // Mutable live limits the support mock reflects back.
  let globalLimit: number;
  const backendLimit = new Map<string, number>();

  // Created fresh per test so `restoreMocks: true` (which clears implementations
  // between tests) doesn't leave the mocks as no-ops.
  let support: {
    requireSettings: ReturnType<typeof vi.fn>;
    requireBackend: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    globalLimit = 10;
    backendLimit.clear();
    support = {
      requireSettings: vi.fn(async () => ({ concurrencyLimit: globalLimit })),
      requireBackend: vi.fn(async (id: string) => ({
        concurrencyLimit: backendLimit.get(id) ?? 1,
      })),
    };
    gate = new ConcurrencyGate(support as unknown as RunSupportService);
  });

  /** A tiny helper that flags when an acquire() actually resolved. */
  function track(p: Promise<{ waited: boolean }>): {
    done: boolean;
    p: Promise<{ waited: boolean }>;
  } {
    const state = { done: false, p };
    void p.then(() => {
      state.done = true;
    });
    return state;
  }

  const flush = (): Promise<void> => new Promise((r) => setImmediate(r));

  it('admits immediately when a global + per-backend slot is free', async () => {
    globalLimit = 3;
    backendLimit.set('a', 2);
    const r = await gate.acquire('a');
    expect(r).toEqual({ waited: false });
  });

  it('admits up to the per-backend limit, then queues the excess', async () => {
    globalLimit = 10;
    backendLimit.set('a', 2);

    expect(await gate.acquire('a')).toEqual({ waited: false });
    expect(await gate.acquire('a')).toEqual({ waited: false });

    // Third 'a' run exceeds the per-backend cap (2) → parked.
    const third = track(gate.acquire('a'));
    await flush();
    expect(third.done).toBe(false);
  });

  it('admits up to the global limit, then queues the excess', async () => {
    globalLimit = 2;
    backendLimit.set('a', 5);
    backendLimit.set('b', 5);

    expect(await gate.acquire('a')).toEqual({ waited: false });
    expect(await gate.acquire('b')).toEqual({ waited: false });

    // Global cap (2) reached even though each backend has headroom.
    const third = track(gate.acquire('a'));
    await flush();
    expect(third.done).toBe(false);
  });

  it('promotes a parked waiter FIFO on release', async () => {
    globalLimit = 1;
    backendLimit.set('a', 5);

    await gate.acquire('a'); // occupies the single global slot
    const waiter = track(gate.acquire('a'));
    await flush();
    expect(waiter.done).toBe(false);

    await gate.release('a');
    await waiter.p; // resolves now that the slot freed
    expect((await waiter.p).waited).toBe(true);
  });

  it('lets a different backend proceed while one backend is saturated', async () => {
    globalLimit = 10;
    backendLimit.set('a', 1);
    backendLimit.set('b', 1);

    await gate.acquire('a'); // 'a' now saturated
    const aWaiter = track(gate.acquire('a')); // parked: backend 'a' full
    await flush();
    expect(aWaiter.done).toBe(false);

    // A 'b' run is admitted immediately — the parked 'a' waiter must not block
    // a free backend behind it.
    expect(await gate.acquire('b')).toEqual({ waited: false });
  });

  it('preserves FIFO for the global limit: head is not starved by a later backend', async () => {
    // Global cap 1. Head waiter is for 'a' (which is also globally blocking);
    // a later waiter for 'b' must NOT jump the queue while the global cap holds.
    globalLimit = 1;
    backendLimit.set('a', 5);
    backendLimit.set('b', 5);

    await gate.acquire('a'); // single global slot taken
    const aWaiter = track(gate.acquire('a'));
    const bWaiter = track(gate.acquire('b'));
    await flush();
    expect(aWaiter.done).toBe(false);
    expect(bWaiter.done).toBe(false);

    await gate.release('a'); // one global slot frees → head ('a') wins it
    await flush();
    expect(aWaiter.done).toBe(true);
    expect(bWaiter.done).toBe(false); // global cap reached again → 'b' still parked
  });

  // --- P1 regression -------------------------------------------------------

  it('cascade-promotes multiple eligible waiters of different backends on one release', async () => {
    // Global limit high; per-backend 1 each for 'a' and 'b'. Saturate both,
    // then queue one more for each. Releasing the GLOBAL pressure (here by
    // raising nothing — both per-backend slots free on release) must promote
    // BOTH parked waiters in a single drain pass-loop, not just the head.
    globalLimit = 10;
    backendLimit.set('a', 1);
    backendLimit.set('b', 1);

    await gate.acquire('a');
    await gate.acquire('b');
    const aWaiter = track(gate.acquire('a'));
    const bWaiter = track(gate.acquire('b'));
    await flush();
    expect(aWaiter.done).toBe(false);
    expect(bWaiter.done).toBe(false);

    // Free 'a': promotes the parked 'a'. Free 'b': promotes the parked 'b'.
    await gate.release('a');
    await gate.release('b');
    await flush();
    expect(aWaiter.done).toBe(true);
    expect(bWaiter.done).toBe(true);
  });

  it('does not deadlock when the per-backend limit is RAISED live mid-flight', async () => {
    // Backend 'a' starts at limit 1. Saturate it and park two more 'a' waiters.
    globalLimit = 10;
    backendLimit.set('a', 1);

    await gate.acquire('a'); // a-used = 1 (saturated)
    const w1 = track(gate.acquire('a'));
    const w2 = track(gate.acquire('a'));
    await flush();
    expect(w1.done).toBe(false);
    expect(w2.done).toBe(false);

    // Operator raises the per-backend limit to 3 live. A single release must
    // now cascade-promote BOTH parked waiters in one drain (multi-pass), since
    // after the release a-used drops to 0 and the raised cap admits both.
    backendLimit.set('a', 3);
    await gate.release('a'); // a-used 1 → 0; cap now 3 → both w1 & w2 fit
    await flush();
    expect(w1.done).toBe(true);
    expect(w2.done).toBe(true);
  });

  it('does not over-admit when the GLOBAL limit is LOWERED below active', async () => {
    // Admit 3 under a global cap of 3, park a 4th. Then lower the cap to 1
    // (now far below `active`). A release must NOT promote the parked waiter:
    // active (2 after the release) still exceeds the lowered cap (1).
    globalLimit = 3;
    backendLimit.set('a', 10);

    await gate.acquire('a');
    await gate.acquire('a');
    await gate.acquire('a'); // active = 3
    const parked = track(gate.acquire('a'));
    await flush();
    expect(parked.done).toBe(false);

    globalLimit = 1; // lowered below active
    await gate.release('a'); // active 3 → 2, still ≥ lowered cap (1)
    await flush();
    expect(parked.done).toBe(false); // guarded: no over-admission

    // Drain down past the cap; once active < 1 is impossible, only at active 0
    // would a new acquire admit. Release until active drops to 0 then below cap.
    await gate.release('a'); // active → 1
    await flush();
    expect(parked.done).toBe(false); // still at the cap, head held (FIFO)

    await gate.release('a'); // active → 0 < cap (1) → promote
    await flush();
    expect(parked.done).toBe(true);
  });

  it('release floors counters at zero (no negative desync)', async () => {
    globalLimit = 2;
    backendLimit.set('a', 2);
    // Release without a matching acquire must not drive counters negative.
    await gate.release('a');
    await gate.release('a');
    // A fresh acquire still admits immediately.
    expect(await gate.acquire('a')).toEqual({ waited: false });
  });
});
