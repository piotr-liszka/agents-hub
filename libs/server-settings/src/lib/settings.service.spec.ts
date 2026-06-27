import { NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { GUEST_SETTINGS_ID, type Settings } from '@agents-hub/server-database';
import { SettingsService } from './settings.service';
import type { UpdateSettingsDto } from './update-settings.dto';

/**
 * Unit tests for {@link SettingsService}. The repo is a plain `vi.fn()` mock —
 * esbuild drops decorator metadata, so we construct the service directly rather
 * than relying on Nest's DI to inject the repository.
 */
describe('SettingsService', () => {
  let repo: { findOne: ReturnType<typeof vi.fn>; save: ReturnType<typeof vi.fn> };
  let service: SettingsService;

  /** A minimal seeded guest settings row. */
  const seeded = (): Settings =>
    ({
      id: GUEST_SETTINGS_ID,
      defaultBackendId: null,
      worktreesRoot: '/wt',
      runsRoot: '/runs',
      projectRoots: ['/repos'],
      defaultPermissionProfile: 'default',
      concurrencyLimit: 2,
      theme: 'dark',
    }) as unknown as Settings;

  beforeEach(() => {
    repo = { findOne: vi.fn(), save: vi.fn() };
    service = new SettingsService(repo as unknown as Repository<Settings>);
  });

  describe('get', () => {
    it('returns the guest settings row keyed by GUEST_SETTINGS_ID', async () => {
      const row = seeded();
      repo.findOne.mockResolvedValue(row);

      const result = await service.get();

      expect(result).toBe(row);
      expect(repo.findOne).toHaveBeenCalledWith({
        where: { id: GUEST_SETTINGS_ID },
      });
    });

    it('throws NotFoundException when the row is not seeded', async () => {
      repo.findOne.mockResolvedValue(null);

      await expect(service.get()).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.get()).rejects.toThrow(/pnpm db:seed/);
      expect(repo.save).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('merges the patch onto the loaded row and persists it', async () => {
      const row = seeded();
      repo.findOne.mockResolvedValue(row);
      // save echoes back what it was given (TypeORM returns the merged entity).
      repo.save.mockImplementation(async (e: Settings) => e);

      const patch: UpdateSettingsDto = { theme: 'light', concurrencyLimit: 5 };
      const result = await service.update(patch);

      // Patch was assigned onto the existing row in place.
      expect(result.theme).toBe('light');
      expect(result.concurrencyLimit).toBe(5);
      // Untouched fields are preserved.
      expect(result.worktreesRoot).toBe('/wt');
      // The same (mutated) row instance is what gets saved.
      expect(repo.save).toHaveBeenCalledTimes(1);
      expect(repo.save).toHaveBeenCalledWith(row);
    });

    it('propagates NotFoundException from get() without saving', async () => {
      repo.findOne.mockResolvedValue(null);

      await expect(service.update({ theme: 'light' })).rejects.toBeInstanceOf(NotFoundException);
      expect(repo.save).not.toHaveBeenCalled();
    });

    it('returns the persisted entity from repo.save (not the pre-save row)', async () => {
      const row = seeded();
      const persisted = { ...row, theme: 'solarized' } as Settings;
      repo.findOne.mockResolvedValue(row);
      repo.save.mockResolvedValue(persisted);

      const result = await service.update({ theme: 'solarized' });

      expect(result).toBe(persisted);
    });
  });
});
