import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentBackend, Project } from '@agents-hub/server-database';
import { BackendsController } from './backends.controller';
import { FsController } from './fs.controller';
import { FsService } from './fs.service';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';

@Module({
  imports: [TypeOrmModule.forFeature([AgentBackend, Project])],
  controllers: [BackendsController, ProjectsController, FsController],
  providers: [ProjectsService, FsService],
})
export class ServerCatalogModule {}
