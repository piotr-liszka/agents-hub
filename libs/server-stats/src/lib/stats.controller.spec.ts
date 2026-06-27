import { StatsController } from './stats.controller';
import type { Stats, StatsService } from './stats.service';

/** Unit tests for the thin {@link StatsController} pass-through. */
describe('StatsController', () => {
  it('delegates GET to stats.get()', async () => {
    const stats = { totalRuns: 3 } as unknown as Stats;
    const service = { get: vi.fn().mockResolvedValue(stats) };
    const controller = new StatsController(service as unknown as StatsService);

    await expect(controller.get()).resolves.toBe(stats);
    expect(service.get).toHaveBeenCalledTimes(1);
  });
});
