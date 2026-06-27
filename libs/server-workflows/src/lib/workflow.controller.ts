import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import type { Workflow, WorkflowRun } from '@agents-hub/server-database';
import { CreateWorkflowDto } from './create-workflow.dto';
import { UpdateWorkflowDto } from './update-workflow.dto';
import { LaunchWorkflowDto } from './launch-workflow.dto';
import { WorkflowService, type WorkflowRunDetail } from './workflow.service';

@Controller('workflows')
export class WorkflowController {
  constructor(private readonly workflows: WorkflowService) {}

  // --- templates ----------------------------------------------------------

  /** Create a reusable workflow template. */
  @Post()
  create(@Body() dto: CreateWorkflowDto): Promise<Workflow> {
    return this.workflows.create(dto);
  }

  /** List all workflow templates, newest first. */
  @Get()
  list(): Promise<Workflow[]> {
    return this.workflows.list();
  }

  // --- runs (static paths declared before ':id' to avoid capture) ---------

  /** List workflow runs, newest first. */
  @Get('runs')
  listRuns(): Promise<WorkflowRun[]> {
    return this.workflows.listRuns();
  }

  /** A workflow run with its step runs + accumulated context. */
  @Get('runs/:runId')
  getRun(@Param('runId') runId: string): Promise<WorkflowRunDetail> {
    return this.workflows.getRun(runId);
  }

  /** Approve the run's review worktree: commit + merge into its project. */
  @Post('runs/:runId/approve')
  approve(@Param('runId') runId: string): Promise<WorkflowRun> {
    return this.workflows.approve(runId);
  }

  /** Reject the run's review worktree: discard + mark cancelled. */
  @Post('runs/:runId/reject')
  reject(@Param('runId') runId: string): Promise<WorkflowRun> {
    return this.workflows.reject(runId);
  }

  /** Cancel a running workflow run + its live step runs. */
  @Post('runs/:runId/cancel')
  cancel(@Param('runId') runId: string): Promise<WorkflowRun> {
    return this.workflows.cancel(runId);
  }

  // --- single template ----------------------------------------------------

  @Get(':id')
  get(@Param('id') id: string): Promise<Workflow> {
    return this.workflows.get(id);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateWorkflowDto,
  ): Promise<Workflow> {
    return this.workflows.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string): Promise<void> {
    await this.workflows.remove(id);
  }

  /** Launch a workflow run from a template; returns the created WorkflowRun. */
  @Post(':id/launch')
  launch(
    @Param('id') id: string,
    @Body() dto: LaunchWorkflowDto,
  ): Promise<WorkflowRun> {
    return this.workflows.launch(id, dto);
  }
}
