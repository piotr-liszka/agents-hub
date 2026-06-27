import type { BrowseResponse } from '@agents-hub/shared';
import { FsController } from './fs.controller';
import type { FsService } from './fs.service';

describe('FsController', () => {
  let service: { browse: ReturnType<typeof vi.fn> };
  let controller: FsController;

  beforeEach(() => {
    service = { browse: vi.fn() };
    controller = new FsController(service as unknown as FsService);
  });

  it('delegates browse to the service, forwarding the path', () => {
    const res: BrowseResponse = { path: '/code', parent: '/', entries: [] };
    service.browse.mockReturnValue(res);

    expect(controller.browse('/code')).toBe(res);
    expect(service.browse).toHaveBeenCalledWith('/code');
  });

  it('passes through an undefined path (browse defaults to home)', () => {
    service.browse.mockReturnValue({ path: '/home', parent: '/', entries: [] });
    controller.browse();
    expect(service.browse).toHaveBeenCalledWith(undefined);
  });
});
