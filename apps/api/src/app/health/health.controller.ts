import { Controller, Get } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AgentBackend, Project } from '@agents-hub/server-database';
import type { HealthResponse } from '@agents-hub/shared';

@Controller('health')
export class HealthController {
  constructor(
    @InjectRepository(AgentBackend)
    private readonly backends: Repository<AgentBackend>,
    @InjectRepository(Project)
    private readonly projects: Repository<Project>,
  ) {}

  @Get()
  async health(): Promise<HealthResponse> {
    const [backends, projects] = await Promise.all([
      this.backends.count(),
      this.projects.count(),
    ]);
    return {
      status: 'ok',
      version: process.env['npm_package_version'] ?? '0.0.1',
      uptimeSec: Math.round(process.uptime()),
      backends,
      projects,
    };
  }
}
