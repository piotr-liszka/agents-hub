import { Controller, Get } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AgentBackend } from '@agents-hub/server-database';

@Controller('backends')
export class BackendsController {
  constructor(
    @InjectRepository(AgentBackend)
    private readonly backends: Repository<AgentBackend>,
  ) {}

  @Get()
  list(): Promise<AgentBackend[]> {
    return this.backends.find({ order: { kind: 'ASC' } });
  }
}
