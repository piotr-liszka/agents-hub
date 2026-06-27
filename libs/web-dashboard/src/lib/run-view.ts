import type { AgentEvent, RunStatus } from '@agents-hub/shared';

/** The three lifecycle buckets the queue groups runs into. */
export type RunCategory = 'review' | 'working' | 'done';

const CATEGORY_OF: Record<RunStatus, RunCategory> = {
  queued: 'working',
  running: 'working',
  awaiting_plan_approval: 'review',
  awaiting_review: 'review',
  succeeded: 'done',
  failed: 'done',
  cancelled: 'done',
  rejected: 'done',
};

/** Map a run status to its queue bucket. */
export function categoryOf(status: RunStatus): RunCategory {
  return CATEGORY_OF[status] ?? 'done';
}

/** Sort rank — decisions you owe the agents (review) lead, finished trails. */
export const CATEGORY_RANK: Record<RunCategory, number> = {
  review: 0,
  working: 1,
  done: 2,
};

/** Header chip text + accent CSS var per status. */
export function statusHeader(status: RunStatus): { label: string; color: string } {
  switch (status) {
    case 'queued':
      return { label: 'Queued', color: 'var(--c-build)' };
    case 'running':
      return { label: 'Working', color: 'var(--c-build)' };
    case 'awaiting_plan_approval':
      return { label: 'Plan ready', color: 'var(--c-review)' };
    case 'awaiting_review':
      return { label: 'Ready to review', color: 'var(--c-review)' };
    case 'succeeded':
      return { label: 'Done', color: 'var(--c-done)' };
    case 'rejected':
      return { label: 'Rejected', color: 'var(--danger)' };
    case 'cancelled':
      return { label: 'Cancelled', color: 'var(--text-subtle)' };
    case 'failed':
      return { label: 'Failed', color: 'var(--danger)' };
    default:
      return { label: status, color: 'var(--text-subtle)' };
  }
}

/** First non-empty line of the prompt, used as the card title. */
export function promptTitle(prompt: string): string {
  const line = prompt.split('\n').find((l) => l.trim().length > 0) ?? prompt;
  return line.trim();
}

/** A rendered terminal line. */
export interface TermLine {
  kind: 'cmd' | 'out' | 'ok' | 'warn' | 'cmt';
  who?: string;
  text: string;
}

/** Project a normalized agent event into a terminal line (null = skip). */
export function eventToLine(ev: AgentEvent): TermLine | null {
  switch (ev.kind) {
    case 'run_started':
      return { kind: 'cmd', text: `run started${ev.model ? ' · ' + ev.model : ''}` };
    case 'assistant_message':
      return ev.text?.trim() ? { kind: 'out', who: 'agent', text: ev.text.trim() } : null;
    case 'tool_begin':
      return { kind: 'cmd', text: ev.name };
    case 'tool_result':
      return ev.isError
        ? { kind: 'warn', text: `${ev.name ?? 'tool'} failed` }
        : { kind: 'ok', text: `${ev.name ?? 'tool'} ok` };
    case 'usage':
      return ev.costUsd != null ? { kind: 'cmt', text: `cost $${ev.costUsd.toFixed(4)}` } : null;
    case 'error':
      return { kind: 'warn', text: ev.message };
    case 'run_result': {
      const dur = ev.durationMs ? ` · ${Math.round(ev.durationMs / 1000)}s` : '';
      return { kind: ev.isError ? 'warn' : 'ok', text: `run ${ev.status}${dur}` };
    }
    case 'raw':
      return ev.channel === 'stderr' && ev.line.trim()
        ? { kind: 'out', text: ev.line.trim() }
        : null;
    default:
      return null;
  }
}

/** A classified unified-diff line for colourised rendering. */
export interface DiffLine {
  kind: 'add' | 'del' | 'hunk' | 'meta' | 'ctx';
  text: string;
}

/** Parse a unified diff patch into classified lines. */
export function parseDiff(patch: string): DiffLine[] {
  if (!patch) {
    return [];
  }
  return patch.split('\n').map((text) => {
    if (
      text.startsWith('+++') ||
      text.startsWith('---') ||
      text.startsWith('diff ') ||
      text.startsWith('index ')
    ) {
      return { kind: 'meta' as const, text };
    }
    if (text.startsWith('@@')) {
      return { kind: 'hunk' as const, text };
    }
    if (text.startsWith('+')) {
      return { kind: 'add' as const, text };
    }
    if (text.startsWith('-')) {
      return { kind: 'del' as const, text };
    }
    return { kind: 'ctx' as const, text };
  });
}
