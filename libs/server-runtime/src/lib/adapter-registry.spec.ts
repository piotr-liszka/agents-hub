import { describe, expect, it } from 'vitest';
import type { AgentKind } from '@agents-hub/shared';
import { AdapterRegistry } from './adapter-registry';
import { ClaudeAdapter } from './claude-adapter';
import { GeminiAdapter } from './gemini-adapter';
import { CursorAdapter } from './cursor-adapter';

describe('AdapterRegistry', () => {
  it('registers the three default adapters and maps kind → instance', () => {
    const registry = new AdapterRegistry();
    expect(registry.getAdapter('claude')).toBeInstanceOf(ClaudeAdapter);
    expect(registry.getAdapter('gemini')).toBeInstanceOf(GeminiAdapter);
    expect(registry.getAdapter('cursor-agent')).toBeInstanceOf(CursorAdapter);
  });

  it('returns the adapter whose kind matches the requested kind', () => {
    const registry = new AdapterRegistry();
    expect(registry.getAdapter('claude').kind).toBe('claude');
    expect(registry.getAdapter('gemini').kind).toBe('gemini');
    expect(registry.getAdapter('cursor-agent').kind).toBe('cursor-agent');
  });

  it('has() reports membership', () => {
    const registry = new AdapterRegistry();
    expect(registry.has('claude')).toBe(true);
    expect(registry.has('gemini')).toBe(true);
    expect(registry.has('cursor-agent')).toBe(true);
    expect(registry.has('nope' as AgentKind)).toBe(false);
  });

  it('kinds() lists every registered kind', () => {
    const registry = new AdapterRegistry();
    expect(registry.kinds().sort()).toEqual(['claude', 'cursor-agent', 'gemini']);
  });

  it('throws a descriptive error for an unknown kind', () => {
    const registry = new AdapterRegistry();
    expect(() => registry.getAdapter('mystery' as AgentKind)).toThrowError(
      'No adapter registered for agent kind: mystery',
    );
  });

  it('honors a custom adapter list, replacing the defaults', () => {
    const onlyClaude = new ClaudeAdapter();
    const registry = new AdapterRegistry([onlyClaude]);
    expect(registry.kinds()).toEqual(['claude']);
    expect(registry.getAdapter('claude')).toBe(onlyClaude);
    expect(registry.has('gemini')).toBe(false);
    expect(() => registry.getAdapter('gemini')).toThrow();
  });

  it('last adapter wins when the same kind is registered twice', () => {
    const first = new ClaudeAdapter();
    const second = new ClaudeAdapter();
    const registry = new AdapterRegistry([first, second]);
    expect(registry.kinds()).toEqual(['claude']);
    expect(registry.getAdapter('claude')).toBe(second);
  });
});
