import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RunsController } from './runs.controller';
import type { RunService } from './run.service';

describe('RunsController', () => {
  let runs: {
    launch: ReturnType<typeof vi.fn>;
    list: ReturnType<typeof vi.fn>;
    get: ReturnType<typeof vi.fn>;
    getEvents: ReturnType<typeof vi.fn>;
    getDiff: ReturnType<typeof vi.fn>;
    getLog: ReturnType<typeof vi.fn>;
    evaluateGate: ReturnType<typeof vi.fn>;
    cancel: ReturnType<typeof vi.fn>;
    approve: ReturnType<typeof vi.fn>;
    reject: ReturnType<typeof vi.fn>;
  };
  let controller: RunsController;

  beforeEach(() => {
    runs = {
      launch: vi.fn(async () => ({ id: 'r1' })),
      list: vi.fn(async () => ({ items: [], total: 0 })),
      get: vi.fn(async () => ({ id: 'r1' })),
      getEvents: vi.fn(async () => []),
      getDiff: vi.fn(async () => ({ patch: '' })),
      getLog: vi.fn(async () => 'log'),
      evaluateGate: vi.fn(async () => ({ passed: true, reasons: [] })),
      cancel: vi.fn(async () => ({ id: 'r1' })),
      approve: vi.fn(async () => ({ id: 'r1' })),
      reject: vi.fn(async () => ({ id: 'r1' })),
    };
    controller = new RunsController(runs as unknown as RunService);
  });

  it('launch delegates the dto', async () => {
    const dto = { projectId: 'p', backendId: 'b', prompt: 'hi' };
    await controller.launch(dto);
    expect(runs.launch).toHaveBeenCalledWith(dto);
  });

  it('list forwards the query', async () => {
    await controller.list({ status: 'running' });
    expect(runs.list).toHaveBeenCalledWith({ status: 'running' });
  });

  it('get / events / diff / log / gate / cancel / reject delegate by id', async () => {
    await controller.get('r1');
    await controller.events('r1', 5);
    await controller.diff('r1');
    await controller.log('r1');
    await controller.gate('r1');
    await controller.cancel('r1');
    await controller.reject('r1');
    expect(runs.get).toHaveBeenCalledWith('r1');
    expect(runs.getEvents).toHaveBeenCalledWith('r1', 5);
    expect(runs.getDiff).toHaveBeenCalledWith('r1');
    expect(runs.getLog).toHaveBeenCalledWith('r1');
    expect(runs.evaluateGate).toHaveBeenCalledWith('r1');
    expect(runs.cancel).toHaveBeenCalledWith('r1');
    expect(runs.reject).toHaveBeenCalledWith('r1');
  });

  describe('approve force parsing', () => {
    it('force=true via the query string', async () => {
      await controller.approve('r1', 'true');
      expect(runs.approve).toHaveBeenCalledWith('r1', true);
    });

    it('force=1 via the query string', async () => {
      await controller.approve('r1', '1');
      expect(runs.approve).toHaveBeenCalledWith('r1', true);
    });

    it('force via the body', async () => {
      await controller.approve('r1', undefined, { force: true });
      expect(runs.approve).toHaveBeenCalledWith('r1', true);
    });

    it('defaults to force=false', async () => {
      await controller.approve('r1');
      expect(runs.approve).toHaveBeenCalledWith('r1', false);
    });
  });
});
