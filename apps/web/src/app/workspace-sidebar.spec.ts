import { TestBed } from '@angular/core/testing';
import { CatalogService, ProjectsApi } from '@agents-hub/web-shared';
import type { AgentBackendDto, ProjectContext } from '@agents-hub/shared';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceSidebar } from './workspace-sidebar';

function backend(over: Partial<AgentBackendDto> = {}): AgentBackendDto {
  return {
    id: 'b1',
    kind: 'claude',
    label: 'Claude Code',
    binPath: '/usr/bin/claude',
    defaultModel: 'opus',
    enabled: true,
    extraArgs: [],
    capabilities: null,
    concurrencyLimit: 1,
    createdAt: '',
    updatedAt: '',
    ...over,
  };
}

describe('WorkspaceSidebar', () => {
  let catalog: { backends: ReturnType<typeof vi.fn> };
  let api: { context: ReturnType<typeof vi.fn> };

  function create(projectId: string | null) {
    const fixture = TestBed.createComponent(WorkspaceSidebar);
    fixture.componentRef.setInput('projectId', projectId);
    fixture.detectChanges();
    return fixture;
  }

  beforeEach(async () => {
    catalog = {
      backends: vi
        .fn()
        .mockReturnValue(
          of([
            backend(),
            backend({ id: 'b2', kind: 'gemini', label: 'Gemini CLI', enabled: false }),
          ]),
        ),
    };
    api = {
      context: vi.fn().mockReturnValue(
        of({
          skills: [{ name: 'vitest' }],
          specs: [{ name: 'oauth.md', status: 'review' }],
        } as ProjectContext),
      ),
    };
    await TestBed.configureTestingModule({
      imports: [WorkspaceSidebar],
      providers: [
        { provide: CatalogService, useValue: catalog },
        { provide: ProjectsApi, useValue: api },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('projects backends into agent rows with initials and active flag', () => {
    const c = create('p1').componentInstance;
    const agents = c.agents();
    expect(agents[0]).toMatchObject({
      name: 'Claude Code',
      initials: 'CC',
      role: 'opus',
      active: true,
    });
    expect(agents[1].active).toBe(false);
  });

  it('fetches the project context when a project is selected', () => {
    const c = create('p1').componentInstance;
    expect(api.context).toHaveBeenCalledWith('p1');
    expect(c.skills().length).toBe(1);
    expect(c.specs()[0].name).toBe('oauth.md');
  });

  it('does not fetch context when there is no project', () => {
    const c = create(null).componentInstance;
    expect(api.context).not.toHaveBeenCalled();
    expect(c.skills()).toEqual([]);
  });

  it('surfaces a context fetch error', () => {
    api.context.mockReturnValue(throwError(() => new Error('context boom')));
    const c = create('p1').componentInstance;
    expect(c.contextError()).toBe('context boom');
    expect(c.skills()).toEqual([]);
  });

  it('maps spec status keywords to accent colours, with a fallback', () => {
    const c = create('p1').componentInstance;
    expect(c.specColor('review')).toBe('var(--info)');
    expect(c.specColor('merged')).toBe('var(--success)');
    expect(c.specColor(null)).toBe('var(--text-subtle)');
    expect(c.specColor('unknown')).toBe('var(--text-subtle)');
  });
});
