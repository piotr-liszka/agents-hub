import { TestBed } from '@angular/core/testing';
import { RunsService, type RunListItem, type StreamHandlers } from '@agents-hub/web-shared';
import type { AgentEvent, RunStatus } from '@agents-hub/shared';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskCardComponent } from './task-card.component';

function run(status: RunStatus, over: Partial<RunListItem> = {}): RunListItem {
  return {
    id: 'r1',
    createdAt: '2026-06-24T00:00:00Z',
    updatedAt: '2026-06-24T00:00:00Z',
    projectId: 'p1',
    backendId: 'b1',
    status,
    trigger: 'manual',
    mode: 'single',
    phase: null,
    spec: null,
    prompt: 'Add OAuth refresh\nmore detail',
    model: 'claude-opus',
    permissionMode: null,
    sessionId: null,
    isolation: null,
    cost: { usd: 0.12 },
    summary: 'done',
    error: null,
    startedAt: null,
    endedAt: null,
    projectName: 'demo',
    backendKind: 'claude',
    ...over,
  };
}

describe('TaskCardComponent', () => {
  let runs: {
    streamRun: ReturnType<typeof vi.fn>;
    getDiff: ReturnType<typeof vi.fn>;
    getMedia: ReturnType<typeof vi.fn>;
    approve: ReturnType<typeof vi.fn>;
    reject: ReturnType<typeof vi.fn>;
    approvePlan: ReturnType<typeof vi.fn>;
    rejectPlan: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
  };
  let streamHandlers: StreamHandlers | undefined;
  const closeSpy = vi.fn();

  function create(r: RunListItem) {
    const fixture = TestBed.createComponent(TaskCardComponent);
    fixture.componentRef.setInput('run', r);
    fixture.detectChanges();
    return fixture;
  }

  beforeEach(async () => {
    streamHandlers = undefined;
    runs = {
      streamRun: vi.fn((_id, _status, handlers: StreamHandlers) => {
        streamHandlers = handlers;
        return { close: closeSpy, reconnect: vi.fn() };
      }),
      getDiff: vi
        .fn()
        .mockReturnValue(
          of({ patch: '@@ -1 +1 @@\n-a\n+b', insertions: 1, deletions: 1, filesChanged: 1 }),
        ),
      getMedia: vi.fn().mockReturnValue(of([])),
      approve: vi.fn().mockReturnValue(of(run('succeeded'))),
      reject: vi.fn().mockReturnValue(of(run('rejected'))),
      approvePlan: vi.fn().mockReturnValue(of(run('running', { phase: 'implement' }))),
      rejectPlan: vi.fn().mockReturnValue(of(run('rejected'))),
      cancel: vi.fn().mockReturnValue(of(run('cancelled'))),
    };
    await TestBed.configureTestingModule({
      imports: [TaskCardComponent],
      providers: [{ provide: RunsService, useValue: runs }],
    }).compileComponents();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('derives category, title and header from the run', () => {
    const c = create(run('running')).componentInstance;
    expect(c.category()).toBe('working');
    expect(c.title()).toBe('Add OAuth refresh');
    expect(c.header().label).toBe('Working');
  });

  it('opens a live terminal on toggle and accumulates streamed lines', () => {
    const c = create(run('running')).componentInstance;
    c.toggleTerminal();
    expect(runs.streamRun).toHaveBeenCalledOnce();
    expect(c.terminalOpen()).toBe(true);

    streamHandlers?.onEvent({
      runId: 'r1',
      cli: 'claude',
      ts: 0,
      seq: 1,
      kind: 'tool_begin',
      name: 'Bash',
    } as AgentEvent);
    expect(c.lines().length).toBe(1);
    expect(c.lines()[0].text).toBe('Bash');
  });

  it('does not re-open the stream when toggled twice', () => {
    const c = create(run('running')).componentInstance;
    c.toggleTerminal();
    c.toggleTerminal();
    c.toggleTerminal();
    expect(runs.streamRun).toHaveBeenCalledOnce();
  });

  it('loads the diff lazily when expanded', () => {
    const c = create(run('awaiting_review')).componentInstance;
    expect(runs.getDiff).not.toHaveBeenCalled();
    c.toggleDiff();
    expect(runs.getDiff).toHaveBeenCalledWith('r1');
    expect(c.diffLines().length).toBeGreaterThan(0);
  });

  it('approves and emits changed', () => {
    const fixture = create(run('awaiting_review'));
    const c = fixture.componentInstance;
    const changed = vi.fn();
    c.changed.subscribe(changed);
    c.approve();
    expect(runs.approve).toHaveBeenCalledWith('r1', false);
    expect(changed).toHaveBeenCalled();
  });

  it('surfaces merge-gate reasons on a 422 approve', () => {
    runs.approve.mockReturnValue(
      throwError(() => ({ status: 422, error: { reasons: ['tests failed', 'too many files'] } })),
    );
    const c = create(run('awaiting_review')).componentInstance;
    c.approve();
    expect(c.gateReasons()).toEqual(['tests failed', 'too many files']);
  });

  it('force-approves after a gate block', () => {
    const c = create(run('awaiting_review')).componentInstance;
    c.approve(true);
    expect(runs.approve).toHaveBeenCalledWith('r1', true);
  });

  it('rejects after confirmation', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const c = create(run('awaiting_review')).componentInstance;
    c.reject();
    expect(runs.reject).toHaveBeenCalledWith('r1');
  });

  it('does not reject when confirmation is declined', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const c = create(run('awaiting_review')).componentInstance;
    c.reject();
    expect(runs.reject).not.toHaveBeenCalled();
  });

  it('cancels a working run', () => {
    const c = create(run('running')).componentInstance;
    c.cancel();
    expect(runs.cancel).toHaveBeenCalledWith('r1');
  });

  it('renders a merged row for a terminal run', () => {
    const el = create(run('succeeded')).nativeElement as HTMLElement;
    expect(el.querySelector('.merged')).toBeTruthy();
  });

  it('tags the merged row with its terminal status (drives the icon/colour)', () => {
    const ok = create(run('succeeded')).nativeElement as HTMLElement;
    expect(ok.querySelector('.merged')?.getAttribute('data-status')).toBe('succeeded');
    const failed = create(run('failed')).nativeElement as HTMLElement;
    expect(failed.querySelector('.merged')?.getAttribute('data-status')).toBe('failed');
  });

  it('maps gutter glyphs', () => {
    const c = create(run('running')).componentInstance;
    expect(c.gutter('cmd')).toBe('$');
    expect(c.gutter('ok')).toBe('✓');
    expect(c.gutter('warn')).toBe('!');
  });

  describe('review media gallery', () => {
    it('loads media for a run in review and splits videos / screenshots', () => {
      runs.getMedia.mockReturnValue(
        of([
          {
            id: 'm1',
            kind: 'video',
            filename: 'review.mp4',
            url: '/api/runs/r1/media/m1',
            meta: {},
            createdAt: '2026-06-24T00:00:00Z',
          },
          {
            id: 'm2',
            kind: 'screenshot',
            filename: 'review-01.png',
            url: '/api/runs/r1/media/m2',
            meta: {},
            createdAt: '2026-06-24T00:00:00Z',
          },
        ]),
      );
      const fixture = create(run('awaiting_review'));
      const c = fixture.componentInstance;
      expect(runs.getMedia).toHaveBeenCalledWith('r1');
      expect(c.videos().length).toBe(1);
      expect(c.screenshots().length).toBe(1);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('video.media-video')).toBeTruthy();
      expect(el.querySelector('.shot img')).toBeTruthy();
    });

    it('does not load media for a working run', () => {
      create(run('running'));
      expect(runs.getMedia).not.toHaveBeenCalled();
    });

    it('shows a recording hint while media has not landed yet', () => {
      const fixture = create(run('awaiting_review'));
      const c = fixture.componentInstance;
      // getMedia returned [] (default) → bounded poll armed.
      expect(c.mediaPolling()).toBe(true);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('.media-hint')).toBeTruthy();
    });
  });

  describe('two-step plan gate', () => {
    const planRun = () =>
      run('awaiting_plan_approval', { mode: 'two_step', phase: 'plan', spec: '# Spec\n- step 1' });

    it('treats plan approval as a review-bucket card with a Plan ready header', () => {
      const c = create(planRun()).componentInstance;
      expect(c.category()).toBe('review');
      expect(c.isPlanApproval()).toBe(true);
      expect(c.header().label).toBe('Plan ready');
    });

    it('renders the spec and does not load review media yet', () => {
      const el = create(planRun()).nativeElement as HTMLElement;
      expect(el.querySelector('.spec-body')?.textContent).toContain('# Spec');
      expect(runs.getMedia).not.toHaveBeenCalled();
    });

    it('approves the plan and emits changed', () => {
      const fixture = create(planRun());
      const c = fixture.componentInstance;
      const changed = vi.fn();
      c.changed.subscribe(changed);
      c.approvePlan();
      expect(runs.approvePlan).toHaveBeenCalledWith('r1');
      expect(changed).toHaveBeenCalled();
    });

    it('rejects the plan after confirmation', () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      const c = create(planRun()).componentInstance;
      c.rejectPlan();
      expect(runs.rejectPlan).toHaveBeenCalledWith('r1');
    });

    it('does not reject the plan when confirmation is declined', () => {
      vi.spyOn(window, 'confirm').mockReturnValue(false);
      const c = create(planRun()).componentInstance;
      c.rejectPlan();
      expect(runs.rejectPlan).not.toHaveBeenCalled();
    });
  });
});
