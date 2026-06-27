import { describe, expect, it } from 'vitest';
import type { WorkflowContext, WorkflowRunInput } from '@agents-hub/server-database';
import { render, runPool } from './workflow.util';

const ctx = (
  input: WorkflowRunInput,
  context: WorkflowContext,
): { input: WorkflowRunInput; context: WorkflowContext } => ({ input, context });

const emptyContext = (): WorkflowContext => ({ steps: {} });

describe('render', () => {
  it('substitutes {{input.prompt}} and {{input.projectId}}', () => {
    const out = render('do {{input.prompt}} on {{input.projectId}}', {
      input: { prompt: 'a thing', projectId: 'proj-1' },
      context: emptyContext(),
    });
    expect(out).toBe('do a thing on proj-1');
  });

  it('renders missing input fields as empty strings', () => {
    const out = render('[{{input.prompt}}][{{input.projectId}}]', {
      input: {},
      context: emptyContext(),
    });
    expect(out).toBe('[][]');
  });

  it('substitutes {{steps.<key>.summary}} and {{steps.<key>.lastText}}', () => {
    const context: WorkflowContext = {
      steps: {
        plan: { summary: 'the plan', lastText: 'final words' },
      },
    };
    const out = render('S={{steps.plan.summary}} L={{steps.plan.lastText}}', ctx({}, context));
    expect(out).toBe('S=the plan L=final words');
  });

  it('renders empty string for an unknown step key', () => {
    const out = render('[{{steps.missing.summary}}]', ctx({}, emptyContext()));
    expect(out).toBe('[]');
  });

  it('renders empty string when a present step lacks the requested field', () => {
    const context: WorkflowContext = { steps: { plan: { summary: 'x' } } };
    expect(render('[{{steps.plan.lastText}}]', ctx({}, context))).toBe('[]');
  });

  it('renders empty string for an unknown step sub-field', () => {
    const context: WorkflowContext = { steps: { plan: { summary: 'x' } } };
    expect(render('[{{steps.plan.bogus}}]', ctx({}, context))).toBe('[]');
  });

  it('renders empty string for an unknown input field', () => {
    expect(render('[{{input.bogus}}]', ctx({ prompt: 'p' }, emptyContext()))).toBe('[]');
  });

  it('renders empty string for a completely unknown top-level token', () => {
    expect(render('[{{whatever.x}}]', ctx({}, emptyContext()))).toBe('[]');
  });

  it('renders empty string for a steps token without the 3-part shape', () => {
    // {{steps.plan}} has only 2 parts → not a summary/lastText reference.
    const context: WorkflowContext = { steps: { plan: { summary: 'x' } } };
    expect(render('[{{steps.plan}}]', ctx({}, context))).toBe('[]');
  });

  it('tolerates whitespace inside the braces', () => {
    expect(render('[{{  input.prompt  }}]', ctx({ prompt: 'p' }, emptyContext()))).toBe('[p]');
  });

  it('handles undefined steps record gracefully', () => {
    const context = { steps: undefined } as unknown as WorkflowContext;
    expect(render('[{{steps.plan.summary}}]', ctx({}, context))).toBe('[]');
  });

  it('leaves non-token text untouched and supports multiple occurrences', () => {
    const out = render('{{input.prompt}}-{{input.prompt}} literal', {
      input: { prompt: 'X' },
      context: emptyContext(),
    });
    expect(out).toBe('X-X literal');
  });

  it('does not evaluate expressions — only literal token names are matched', () => {
    // Anything not matching the [\w.]+ token grammar is left verbatim.
    const out = render('{{ 1 + 1 }} and {{input.prompt}}', {
      input: { prompt: 'P' },
      context: emptyContext(),
    });
    expect(out).toBe('{{ 1 + 1 }} and P');
  });
});

describe('runPool', () => {
  it('returns results in input order regardless of completion order', async () => {
    const items = [30, 10, 20, 5];
    const results = await runPool(items, 2, async (n) => {
      await new Promise((r) => setTimeout(r, n));
      return n * 2;
    });
    expect(results).toEqual([60, 20, 40, 10]);
  });

  it('passes the correct index to the worker', async () => {
    const seen: Array<[unknown, number]> = [];
    await runPool(['a', 'b', 'c'], 2, async (item, index) => {
      seen.push([item, index]);
      return index;
    });
    expect(seen.sort((a, b) => a[1] - b[1])).toEqual([
      ['a', 0],
      ['b', 1],
      ['c', 2],
    ]);
  });

  it('never exceeds the concurrency limit', async () => {
    let active = 0;
    let maxActive = 0;
    const items = Array.from({ length: 12 }, (_, i) => i);
    await runPool(items, 3, async (n) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return n;
    });
    expect(maxActive).toBeLessThanOrEqual(3);
    expect(maxActive).toBe(3);
  });

  it('runs strictly serially when limit is 1', async () => {
    let active = 0;
    let maxActive = 0;
    await runPool([1, 2, 3, 4], 1, async (n) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 2));
      active--;
      return n;
    });
    expect(maxActive).toBe(1);
  });

  it('handles limit >= number of items (caps at item count)', async () => {
    let active = 0;
    let maxActive = 0;
    const items = [1, 2, 3];
    const results = await runPool(items, 100, async (n) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return n * 10;
    });
    expect(results).toEqual([10, 20, 30]);
    // Never spins up more workers than there are items.
    expect(maxActive).toBe(3);
  });

  it('returns an empty array for empty input without invoking the worker', async () => {
    const worker = vi.fn();
    const results = await runPool([], 4, worker);
    expect(results).toEqual([]);
    expect(worker).not.toHaveBeenCalled();
  });

  it('propagates a worker error (rejects the pool)', async () => {
    await expect(
      runPool([1, 2, 3], 2, async (n) => {
        if (n === 2) throw new Error('boom');
        return n;
      }),
    ).rejects.toThrow('boom');
  });

  it('treats a limit below 1 as a single worker', async () => {
    let active = 0;
    let maxActive = 0;
    const results = await runPool([1, 2, 3], 0, async (n) => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 2));
      active--;
      return n;
    });
    expect(results).toEqual([1, 2, 3]);
    expect(maxActive).toBe(1);
  });
});
