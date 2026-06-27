import type { AgentKind } from '@agents-hub/shared';
import type { AgentAdapter } from './adapter';
import { ClaudeAdapter } from './claude-adapter';
import { CursorAdapter } from './cursor-adapter';
import { GeminiAdapter } from './gemini-adapter';

/**
 * Maps an {@link AgentKind} to its adapter instance. Adapters are stateless
 * (per-run state lives in the parser), so a single shared instance per kind
 * is reused for the process lifetime.
 */
export class AdapterRegistry {
  private readonly adapters = new Map<AgentKind, AgentAdapter>();

  constructor(adapters?: AgentAdapter[]) {
    const defaults = adapters ?? [
      new ClaudeAdapter(),
      new GeminiAdapter(),
      new CursorAdapter(),
    ];
    for (const adapter of defaults) {
      this.adapters.set(adapter.kind, adapter);
    }
  }

  /** Returns the adapter for a kind, or throws if none is registered. */
  getAdapter(kind: AgentKind): AgentAdapter {
    const adapter = this.adapters.get(kind);
    if (!adapter) {
      throw new Error(`No adapter registered for agent kind: ${kind}`);
    }
    return adapter;
  }

  /** True when an adapter is registered for the kind. */
  has(kind: AgentKind): boolean {
    return this.adapters.has(kind);
  }

  /** All registered kinds. */
  kinds(): AgentKind[] {
    return [...this.adapters.keys()];
  }
}
