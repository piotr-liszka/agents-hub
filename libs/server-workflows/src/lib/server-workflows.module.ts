import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Project,
  Run,
  Workflow,
  WorkflowRun,
  WorkflowStepRun,
} from '@agents-hub/server-database';
import { ServerRunsModule } from '@agents-hub/server-runs';
import { WorkflowController } from './workflow.controller';
import { WorkflowService } from './workflow.service';

/**
 * Multi-agent workflow engine. Reuses {@link RunService},
 * {@link RunSupportService}, {@link ReviewService}, and {@link WorktreeService}
 * (all exported by ServerRunsModule) to drive the underlying agent runs and
 * share project/backend lookups + the worktree review (merge/discard)
 * sequences.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Workflow,
      WorkflowRun,
      WorkflowStepRun,
      Project,
      Run,
    ]),
    ServerRunsModule,
  ],
  controllers: [WorkflowController],
  providers: [WorkflowService],
  exports: [WorkflowService],
})
export class ServerWorkflowsModule {}
