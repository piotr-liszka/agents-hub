import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewService } from './review.service';

describe('ReviewService', () => {
  let worktrees: {
    commitAll: ReturnType<typeof vi.fn>;
    merge: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };
  let service: ReviewService;

  beforeEach(() => {
    worktrees = {
      commitAll: vi.fn(),
      merge: vi.fn(),
      remove: vi.fn(),
    };
    service = new ReviewService(worktrees as never);
  });

  const worktree = { path: '/wt', branch: 'agents-hub/r1', baseSha: 'base' };

  it('reviewMerge commits, merges, removes — in that order — and returns the sha', async () => {
    worktrees.commitAll.mockResolvedValue('deadbeef');
    worktrees.merge.mockResolvedValue(undefined);
    worktrees.remove.mockResolvedValue(undefined);

    const res = await service.reviewMerge(worktree, '/repo', 'merge', 'msg');

    expect(res).toEqual({ commit: 'deadbeef' });
    expect(worktrees.commitAll).toHaveBeenCalledWith('/wt', 'msg');
    expect(worktrees.merge).toHaveBeenCalledWith('/repo', 'agents-hub/r1', 'merge');
    expect(worktrees.remove).toHaveBeenCalledWith('/wt');

    // Ordering: commit → merge → remove.
    const order = [
      worktrees.commitAll.mock.invocationCallOrder[0],
      worktrees.merge.mock.invocationCallOrder[0],
      worktrees.remove.mock.invocationCallOrder[0],
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('reviewMerge passes the squash strategy through', async () => {
    worktrees.commitAll.mockResolvedValue('sha');
    worktrees.merge.mockResolvedValue(undefined);
    worktrees.remove.mockResolvedValue(undefined);

    await service.reviewMerge(worktree, '/repo', 'squash', 'msg');
    expect(worktrees.merge).toHaveBeenCalledWith('/repo', 'agents-hub/r1', 'squash');
  });

  it('reviewDiscard removes the worktree', async () => {
    worktrees.remove.mockResolvedValue(undefined);
    await service.reviewDiscard({ path: '/wt' });
    expect(worktrees.remove).toHaveBeenCalledWith('/wt');
  });

  it('reviewDiscard swallows a removal error (never throws)', async () => {
    worktrees.remove.mockRejectedValue(new Error('stale worktree'));
    await expect(service.reviewDiscard({ path: '/wt' })).resolves.toBeUndefined();
  });
});
