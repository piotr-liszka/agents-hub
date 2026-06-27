import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StreamableFile } from '@nestjs/common';
import type { Project } from '@agents-hub/server-database';
import { ProjectsController } from './projects.controller';
import type { ProjectsService } from './projects.service';

/** Unit tests for {@link ProjectsController}. */
describe('ProjectsController', () => {
  let service: {
    list: ReturnType<typeof vi.fn>;
    register: ReturnType<typeof vi.fn>;
    initialize: ReturnType<typeof vi.fn>;
    touchOpened: ReturnType<typeof vi.fn>;
    getFavicon: ReturnType<typeof vi.fn>;
    context: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };
  let controller: ProjectsController;

  beforeEach(() => {
    service = {
      list: vi.fn(),
      register: vi.fn(),
      initialize: vi.fn(),
      touchOpened: vi.fn(),
      getFavicon: vi.fn(),
      context: vi.fn(),
      remove: vi.fn(),
    };
    controller = new ProjectsController(service as unknown as ProjectsService);
  });

  it('delegates list to the service', async () => {
    const rows = [
      { id: '1', name: 'alpha', initialized: true },
      { id: '2', name: 'beta', initialized: false },
    ];
    service.list.mockResolvedValue(rows);

    const result = await controller.list();

    expect(result).toBe(rows);
    expect(service.list).toHaveBeenCalledOnce();
  });

  it('delegates initialize to the service', async () => {
    const dto = { id: 'p1', initialized: true };
    service.initialize.mockResolvedValue(dto);

    await expect(controller.initialize('p1')).resolves.toBe(dto);
    expect(service.initialize).toHaveBeenCalledWith('p1');
  });

  it('delegates register to the service', async () => {
    const created = { id: 'p1' } as Project;
    service.register.mockResolvedValue(created);
    const dto = { absPath: '/code/app' };

    await expect(controller.register(dto)).resolves.toBe(created);
    expect(service.register).toHaveBeenCalledWith(dto);
  });

  it('delegates context to the service', async () => {
    const ctx = { skills: [], specs: [] };
    service.context.mockResolvedValue(ctx);

    await expect(controller.context('p1')).resolves.toBe(ctx);
    expect(service.context).toHaveBeenCalledWith('p1');
  });

  it('delegates open to the service', async () => {
    const dto = { id: 'p1', initialized: true };
    service.touchOpened.mockResolvedValue(dto);

    await expect(controller.open('p1')).resolves.toBe(dto);
    expect(service.touchOpened).toHaveBeenCalledWith('p1');
  });

  it('streams the resolved favicon as a StreamableFile', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ah-favicon-'));
    const path = join(dir, 'favicon.ico');
    writeFileSync(path, 'icon-bytes');
    service.getFavicon.mockResolvedValue({
      path,
      contentType: 'image/x-icon',
      filename: 'favicon.ico',
    });

    const result = await controller.favicon('p1');

    expect(service.getFavicon).toHaveBeenCalledWith('p1');
    expect(result).toBeInstanceOf(StreamableFile);
    expect(result.getHeaders().type).toBe('image/x-icon');
    // The StreamableFile opens the file lazily and is never consumed here;
    // close it (and swallow the resulting abort) before deleting the temp file
    // so the late open doesn't surface as an unhandled ENOENT.
    result
      .getStream()
      .on('error', () => undefined)
      .destroy();
    rmSync(dir, { recursive: true, force: true });
  });

  it('delegates remove to the service', async () => {
    service.remove.mockResolvedValue(undefined);
    await controller.remove('p1');
    expect(service.remove).toHaveBeenCalledWith('p1');
  });
});
