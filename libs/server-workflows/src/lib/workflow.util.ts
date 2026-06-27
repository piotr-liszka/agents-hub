import type { WorkflowContext, WorkflowRunInput } from '@agents-hub/server-database';

/**
 * Render a prompt template against the accumulated workflow context. Supports
 * (no eval — pure token substitution):
 *  - {{input.prompt}}            → input.prompt
 *  - {{input.projectId}}         → input.projectId
 *  - {{steps.<key>.summary}}     → context.steps[key].summary
 *  - {{steps.<key>.lastText}}    → context.steps[key].lastText
 * Unknown tokens render as empty strings.
 */
export function render(
  template: string,
  ctx: { input: WorkflowRunInput; context: WorkflowContext },
): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_match, token: string) => {
    const parts = token.split('.');
    if (parts[0] === 'input') {
      if (parts[1] === 'prompt') return ctx.input.prompt ?? '';
      if (parts[1] === 'projectId') return ctx.input.projectId ?? '';
      return '';
    }
    if (parts[0] === 'steps' && parts.length === 3) {
      const step = ctx.context.steps?.[parts[1]];
      if (!step) return '';
      if (parts[2] === 'summary') return step.summary ?? '';
      if (parts[2] === 'lastText') return step.lastText ?? '';
      return '';
    }
    return '';
  });
}

/**
 * Run async tasks with a bounded concurrency, preserving input order in the
 * returned results. A simple worker-pool over a shared cursor.
 */
export async function runPool<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  const concurrency = Math.max(1, Math.min(limit, items.length || 1));
  let cursor = 0;

  async function pump(): Promise<void> {
    while (true) {
      const index = cursor++;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => pump()));
  return results;
}
