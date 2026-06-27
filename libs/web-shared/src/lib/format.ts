/**
 * Neutral web-side formatting + status helpers shared across features
 * (runs, schedules, workflows, dashboard). No feature imports — anything in
 * here is safe to use from any component.
 */

/** Badge severity buckets, mapped to CSS modifier classes in styles.scss. */
export type Severity = 'ok' | 'err' | 'accent' | 'muted';

/**
 * Single status → severity map covering run, workflow-run and workflow-step
 * statuses (they share the same semantics). Anything not listed falls back to
 * 'muted'.
 */
const STATUS_SEVERITY: Record<string, Severity> = {
  // shared / running-ish
  running: 'accent',
  awaiting_plan_approval: 'accent',
  awaiting_review: 'accent',
  queued: 'muted',
  pending: 'muted',
  skipped: 'muted',
  // success
  succeeded: 'ok',
  // failure
  failed: 'err',
  cancelled: 'err',
  rejected: 'err',
};

/**
 * Map any run / workflow / step status to a badge CSS modifier class
 * (ok | err | accent | muted).
 */
export function statusBadgeClass(status: string): Severity {
  return STATUS_SEVERITY[status] ?? 'muted';
}

/** Compact relative time: "12s ago"/"3m ago" for the past, "in 2h"/"in 5d" for the future. */
export function relativeTime(iso: string | null | undefined): string {
  if (!iso) {
    return '—';
  }
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) {
    return '—';
  }
  const deltaMs = Date.now() - then;
  const future = deltaMs < 0;
  const fmt = (n: number, unit: string): string => (future ? `in ${n}${unit}` : `${n}${unit} ago`);
  const s = Math.floor(Math.abs(deltaMs) / 1000);
  if (s < 60) return fmt(s, 's');
  const m = Math.floor(s / 60);
  if (m < 60) return fmt(m, 'm');
  const h = Math.floor(m / 60);
  if (h < 24) return fmt(h, 'h');
  const d = Math.floor(h / 24);
  return fmt(d, 'd');
}

/** Format a cost in USD, or a dash when unknown. */
export function formatCost(usd: number | null | undefined): string {
  if (usd === null || usd === undefined) {
    return '—';
  }
  return `$${usd.toFixed(usd < 0.01 ? 4 : 3)}`;
}

/** Human-readable duration between two ISO timestamps. */
export function formatDuration(
  start: string | null | undefined,
  end: string | null | undefined,
): string {
  if (!start || !end) {
    return '—';
  }
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (Number.isNaN(ms) || ms < 0) {
    return '—';
  }
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}
