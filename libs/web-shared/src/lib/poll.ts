import { Observable, fromEvent, interval, merge } from 'rxjs';
import { filter } from 'rxjs/operators';

/**
 * Emit on a fixed interval for polling, but pause while the tab is hidden
 * (`document.hidden`) and emit promptly again when it becomes visible — so a
 * backgrounded tab stops hammering the API and refreshes on return.
 *
 * Like a bare `interval(ms)`, it does NOT emit on subscribe; callers do their
 * own initial load. Pipe through `takeUntilDestroyed()` at the call site to tie
 * it to the component lifecycle. The optional `predicate` is an extra gate
 * (e.g. stop once a run reaches a terminal status).
 *
 * @param intervalMs  How often to emit while the tab is visible.
 * @param predicate   Optional gate — only emit when it returns true.
 */
export function pollWhile(intervalMs: number, predicate?: () => boolean): Observable<unknown> {
  const hasDocument = typeof document !== 'undefined';
  const visible = (): boolean => !hasDocument || !document.hidden;

  // Re-check the gate on each tick AND when visibility flips, so we fire
  // promptly on tab focus instead of waiting up to intervalMs. Outside a DOM
  // (SSR / non-browser) there's no `document` to listen on, so fall back to a
  // plain interval — never reference `document` when it's absent.
  const tick$ = interval(intervalMs);
  const sources$ = hasDocument ? merge(tick$, fromEvent(document, 'visibilitychange')) : tick$;

  return sources$.pipe(filter(() => visible() && (predicate?.() ?? true)));
}
