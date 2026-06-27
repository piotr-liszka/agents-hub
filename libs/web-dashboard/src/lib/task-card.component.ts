import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import {
  RunsService,
  apiErrorMessage,
  type RunDiff,
  type RunListItem,
  type RunMediaItem,
  type RunStream,
} from '@agents-hub/web-shared';
import { AhUiAvatar, AhUiIcon } from '@agents-hub/web-ui';
import {
  categoryOf,
  eventToLine,
  parseDiff,
  promptTitle,
  statusHeader,
  type DiffLine,
  type RunCategory,
  type TermLine,
} from './run-view';

/** Bounded poll for review media, which the daemon records in the background. */
const MEDIA_POLL_MAX = 12;
const MEDIA_POLL_INTERVAL_MS = 5_000;

/**
 * One run rendered as a queue card. Three shapes by lifecycle bucket:
 *  - working  — calm, with an expandable live terminal (streamed lazily).
 *  - review   — diff + Approve (create PR) / Reject, handling the merge gate.
 *  - done     — a settled, muted summary row.
 */
@Component({
  selector: 'ah-task-card',
  imports: [AhUiIcon, AhUiAvatar],
  templateUrl: './task-card.component.html',
  styleUrl: './task-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TaskCardComponent {
  private readonly runs = inject(RunsService);
  private readonly destroyRef = inject(DestroyRef);

  /** The run this card renders. */
  readonly run = input.required<RunListItem>();
  /** Emitted after an action changes the run, so the parent can refresh. */
  readonly changed = output<void>();

  readonly category = computed<RunCategory>(() => categoryOf(this.run().status));
  readonly header = computed(() => statusHeader(this.run().status));
  /** Two-step plan gate: show the spec + approve/reject-plan instead of a diff. */
  readonly isPlanApproval = computed(() => this.run().status === 'awaiting_plan_approval');
  readonly title = computed(() => promptTitle(this.run().prompt));
  readonly costUsd = computed(() => this.run().cost?.usd ?? null);

  // Working — live terminal.
  readonly terminalOpen = signal(false);
  readonly lines = signal<TermLine[]>([]);
  readonly streaming = signal(false);
  private stream: RunStream | null = null;
  private streamStarted = false;

  // Review — diff + actions.
  readonly diffOpen = signal(false);
  readonly diff = signal<RunDiff | null>(null);
  readonly diffLoading = signal(false);
  readonly diffLines = computed<DiffLine[]>(() => parseDiff(this.diff()?.patch ?? ''));
  readonly busy = signal(false);
  readonly actionError = signal<string | null>(null);
  /** Merge-gate failure reasons (set when approve returns 422). */
  readonly gateReasons = signal<string[] | null>(null);

  // Review — recorded demo media (video + screenshots).
  readonly media = signal<RunMediaItem[]>([]);
  readonly mediaPolling = signal(false);
  readonly videos = computed(() => this.media().filter((m) => m.kind === 'video'));
  readonly screenshots = computed(() => this.media().filter((m) => m.kind === 'screenshot'));
  private mediaStarted = false;
  private mediaTries = 0;
  private mediaTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    // If the run leaves the working bucket, tear the live stream down.
    effect(() => {
      if (this.category() !== 'working' && this.stream) {
        this.closeStream();
        this.terminalOpen.set(false);
      }
    });
    // Once a run is ready for review, load its recorded media (the daemon
    // records in the background, so it may appear a few seconds later — poll a
    // bounded number of times until it shows up).
    effect(() => {
      if (this.category() === 'review' && !this.isPlanApproval() && !this.mediaStarted) {
        this.mediaStarted = true;
        this.loadMedia();
      }
    });
    this.destroyRef.onDestroy(() => {
      this.closeStream();
      this.clearMediaTimer();
    });
  }

  private loadMedia(): void {
    this.runs.getMedia(this.run().id).subscribe({
      next: (m) => {
        this.media.set(m);
        if (m.length === 0 && this.mediaTries < MEDIA_POLL_MAX) {
          this.mediaTries += 1;
          this.mediaPolling.set(true);
          this.mediaTimer = setTimeout(() => this.loadMedia(), MEDIA_POLL_INTERVAL_MS);
        } else {
          this.mediaPolling.set(false);
        }
      },
      error: () => this.mediaPolling.set(false),
    });
  }

  private clearMediaTimer(): void {
    if (this.mediaTimer) {
      clearTimeout(this.mediaTimer);
      this.mediaTimer = null;
    }
  }

  toggleTerminal(): void {
    const open = !this.terminalOpen();
    this.terminalOpen.set(open);
    if (open && !this.streamStarted) {
      this.startStream();
    }
  }

  private startStream(): void {
    this.streamStarted = true;
    this.streaming.set(true);
    const run = this.run();
    this.stream = this.runs.streamRun(run.id, run.status, {
      onEvent: (ev) => {
        const line = eventToLine(ev);
        if (line) {
          this.lines.update((ls) => [...ls, line].slice(-200));
        }
      },
      onStatus: () => this.changed.emit(),
      onClose: () => this.streaming.set(false),
    });
  }

  private closeStream(): void {
    this.stream?.close();
    this.stream = null;
  }

  toggleDiff(): void {
    const open = !this.diffOpen();
    this.diffOpen.set(open);
    if (open && !this.diff() && !this.diffLoading()) {
      this.loadDiff();
    }
  }

  private loadDiff(): void {
    this.diffLoading.set(true);
    this.runs.getDiff(this.run().id).subscribe({
      next: (d) => {
        this.diff.set(d);
        this.diffLoading.set(false);
      },
      error: () => {
        this.diff.set({ patch: '' });
        this.diffLoading.set(false);
      },
    });
  }

  approve(force = false): void {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.actionError.set(null);
    this.gateReasons.set(null);
    this.runs.approve(this.run().id, force).subscribe({
      next: () => {
        this.busy.set(false);
        this.changed.emit();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.handleApproveError(e);
      },
    });
  }

  /** A 422 means the merge gate blocked the merge; surface the reasons. */
  private handleApproveError(e: unknown): void {
    const err = e as { status?: number; error?: { reasons?: string[] } };
    if (err.status === 422 && Array.isArray(err.error?.reasons)) {
      this.gateReasons.set(err.error.reasons);
    } else {
      this.actionError.set(apiErrorMessage(e));
    }
  }

  reject(): void {
    if (this.busy()) {
      return;
    }
    if (!confirm('Reject this run and discard its changes?')) {
      return;
    }
    this.busy.set(true);
    this.actionError.set(null);
    this.runs.reject(this.run().id).subscribe({
      next: () => {
        this.busy.set(false);
        this.changed.emit();
      },
      error: (e) => {
        this.busy.set(false);
        this.actionError.set(apiErrorMessage(e));
      },
    });
  }

  /** Two-step: approve the plan + spec, kicking off the implement phase. */
  approvePlan(): void {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.actionError.set(null);
    this.runs.approvePlan(this.run().id).subscribe({
      next: () => {
        this.busy.set(false);
        this.changed.emit();
      },
      error: (e) => {
        this.busy.set(false);
        this.actionError.set(apiErrorMessage(e));
      },
    });
  }

  /** Two-step: reject the plan and discard the run. */
  rejectPlan(): void {
    if (this.busy()) {
      return;
    }
    if (!confirm('Reject this plan and discard the run?')) {
      return;
    }
    this.busy.set(true);
    this.actionError.set(null);
    this.runs.rejectPlan(this.run().id).subscribe({
      next: () => {
        this.busy.set(false);
        this.changed.emit();
      },
      error: (e) => {
        this.busy.set(false);
        this.actionError.set(apiErrorMessage(e));
      },
    });
  }

  /** Terminal gutter glyph for a line kind. */
  gutter(kind: TermLine['kind']): string {
    return { cmd: '$', out: '', ok: '✓', warn: '!', cmt: '#' }[kind];
  }

  cancel(): void {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.actionError.set(null);
    this.runs.cancel(this.run().id).subscribe({
      next: () => {
        this.busy.set(false);
        this.changed.emit();
      },
      error: (e) => {
        this.busy.set(false);
        this.actionError.set(apiErrorMessage(e));
      },
    });
  }
}
