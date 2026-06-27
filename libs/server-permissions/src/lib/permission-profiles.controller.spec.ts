import type { Repository } from 'typeorm';
import type { PermissionProfile } from '@agents-hub/server-database';
import { PermissionProfilesController } from './permission-profiles.controller';

/**
 * Unit tests for {@link PermissionProfilesController}. The controller injects a
 * repository directly, so we construct it with a `vi.fn()`-backed repo mock.
 */
describe('PermissionProfilesController', () => {
  let repo: { find: ReturnType<typeof vi.fn> };
  let controller: PermissionProfilesController;

  beforeEach(() => {
    repo = { find: vi.fn() };
    controller = new PermissionProfilesController(repo as unknown as Repository<PermissionProfile>);
  });

  it('lists profiles ordered by name ascending', async () => {
    const rows = [
      { id: '1', name: 'cautious' },
      { id: '2', name: 'yolo' },
    ] as unknown as PermissionProfile[];
    repo.find.mockResolvedValue(rows);

    const result = await controller.list();

    expect(result).toBe(rows);
    expect(repo.find).toHaveBeenCalledWith({ order: { name: 'ASC' } });
  });

  it('returns an empty array when there are no profiles', async () => {
    repo.find.mockResolvedValue([]);

    await expect(controller.list()).resolves.toEqual([]);
  });
});
