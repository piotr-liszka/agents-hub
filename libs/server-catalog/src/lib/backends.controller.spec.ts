import type { Repository } from 'typeorm';
import type { AgentBackend } from '@agents-hub/server-database';
import { BackendsController } from './backends.controller';

/** Unit tests for {@link BackendsController} (thin repo-backed list endpoint). */
describe('BackendsController', () => {
  let repo: { find: ReturnType<typeof vi.fn> };
  let controller: BackendsController;

  beforeEach(() => {
    repo = { find: vi.fn() };
    controller = new BackendsController(repo as unknown as Repository<AgentBackend>);
  });

  it('lists backends ordered by kind ascending', async () => {
    const rows = [
      { id: '1', kind: 'claude' },
      { id: '2', kind: 'gemini' },
    ] as unknown as AgentBackend[];
    repo.find.mockResolvedValue(rows);

    const result = await controller.list();

    expect(result).toBe(rows);
    expect(repo.find).toHaveBeenCalledWith({ order: { kind: 'ASC' } });
  });

  it('returns an empty array when no backends are configured', async () => {
    repo.find.mockResolvedValue([]);

    await expect(controller.list()).resolves.toEqual([]);
  });
});
