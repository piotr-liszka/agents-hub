import { Controller, Get, Query } from '@nestjs/common';
import type { BrowseResponse } from '@agents-hub/shared';
import { FsService } from './fs.service';

/** Read-only local-filesystem browser backing the project picker. */
@Controller('fs')
export class FsController {
  constructor(private readonly fs: FsService) {}

  /**
   * List the child directories of `path` (defaults to the home directory).
   * Each entry reports whether it is a git repo so the picker can highlight
   * registerable directories.
   */
  @Get('browse')
  browse(@Query('path') path?: string): BrowseResponse {
    return this.fs.browse(path);
  }
}
