import { createReadStream } from 'node:fs';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  StreamableFile,
} from '@nestjs/common';
import { Project } from '@agents-hub/server-database';
import type { ProjectContext } from '@agents-hub/shared';
import { ProjectsService, type ProjectWithStatus } from './projects.service';
import { RegisterProjectDto } from './register-project.dto';
import { UpdateProjectPreviewDto } from './update-project-preview.dto';

@Controller('projects')
export class ProjectsController {
  constructor(private readonly service: ProjectsService) {}

  @Get()
  list(): Promise<ProjectWithStatus[]> {
    return this.service.list();
  }

  /** Register a local git repo by absolute path (idempotent on `absPath`). */
  @Post()
  register(@Body() dto: RegisterProjectDto): Promise<Project> {
    return this.service.register(dto);
  }

  /** Create the repo's first commit so runs can start (idempotent). */
  @Post(':id/initialize')
  initialize(@Param('id') id: string): Promise<ProjectWithStatus> {
    return this.service.initialize(id);
  }

  /** Mark a project as just-opened (drives the switcher's recency order). */
  @Post(':id/open')
  open(@Param('id') id: string): Promise<ProjectWithStatus> {
    return this.service.touchOpened(id);
  }

  /** Stream the project's favicon inline (404 if the repo has none). */
  @Get(':id/favicon')
  async favicon(@Param('id') id: string): Promise<StreamableFile> {
    const { path, contentType, filename } = await this.service.getFavicon(id);
    return new StreamableFile(createReadStream(path), {
      type: contentType,
      disposition: `inline; filename="${filename}"`,
    });
  }

  /** The skills and specs loaded for a project, read off disk. */
  @Get(':id/context')
  context(@Param('id') id: string): Promise<ProjectContext> {
    return this.service.context(id);
  }

  /** Set or clear a project's review-recording config (dev command + URL). */
  @Patch(':id/preview')
  setPreview(
    @Param('id') id: string,
    @Body() dto: UpdateProjectPreviewDto,
  ): Promise<ProjectWithStatus> {
    return this.service.setPreview(id, dto.preview);
  }

  /** Unregister (soft-delete) a project. */
  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id') id: string): Promise<void> {
    return this.service.remove(id);
  }
}
