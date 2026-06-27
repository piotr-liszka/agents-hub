import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  AgentBackend,
  Artifact,
  PermissionProfile,
  Project,
  Run,
  RunEvent,
  Settings,
} from '@agents-hub/server-database';
import { AdapterRegistry, ProcessManager } from '@agents-hub/server-runtime';
import { WorktreeService } from '@agents-hub/server-worktrees';
import { ServerRecordingModule } from '@agents-hub/server-recording';
import { ConcurrencyGate } from './concurrency-gate.service';
import { MergeGateService } from './merge-gate.service';
import { ReviewService } from './review.service';
import { RunSupportService } from './run-support.service';
import { SkillInjectorService } from './skill-injector.service';
import { RunService } from './run.service';
import { RunsController } from './runs.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Run,
      RunEvent,
      Artifact,
      Project,
      AgentBackend,
      Settings,
      PermissionProfile,
    ]),
    ServerRecordingModule,
  ],
  controllers: [RunsController],
  providers: [
    RunService,
    RunSupportService,
    MergeGateService,
    ReviewService,
    SkillInjectorService,
    ConcurrencyGate,
    WorktreeService,
    // Framework-agnostic runtime classes provided as singletons.
    { provide: AdapterRegistry, useValue: new AdapterRegistry() },
    { provide: ProcessManager, useValue: new ProcessManager() },
  ],
  // Export the shared providers external consumers reuse: the workflow engine
  // and scheduler depend on RunService/RunSupportService/ReviewService, and the
  // worktree review sequences ride on WorktreeService.
  exports: [RunService, RunSupportService, ReviewService, WorktreeService],
})
export class ServerRunsModule {}
