import type { Settings } from '@agents-hub/server-database';
import { SettingsController } from './settings.controller';
import type { SettingsService } from './settings.service';
import type { UpdateSettingsDto } from './update-settings.dto';

/**
 * Unit tests for {@link SettingsController}. The controller is a thin pass-
 * through to {@link SettingsService}; we inject a mock service directly.
 */
describe('SettingsController', () => {
  let service: {
    get: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
  };
  let controller: SettingsController;

  beforeEach(() => {
    service = { get: vi.fn(), update: vi.fn() };
    controller = new SettingsController(service as unknown as SettingsService);
  });

  it('delegates GET to settings.get()', async () => {
    const row = { id: 'guest' } as unknown as Settings;
    service.get.mockResolvedValue(row);

    await expect(controller.get()).resolves.toBe(row);
    expect(service.get).toHaveBeenCalledTimes(1);
  });

  it('delegates PATCH to settings.update() with the body', async () => {
    const patch: UpdateSettingsDto = { theme: 'light' };
    const updated = { id: 'guest', theme: 'light' } as unknown as Settings;
    service.update.mockResolvedValue(updated);

    await expect(controller.update(patch)).resolves.toBe(updated);
    expect(service.update).toHaveBeenCalledWith(patch);
  });
});
