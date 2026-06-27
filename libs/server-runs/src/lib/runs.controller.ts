import { createReadStream } from 'node:fs';
import {
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  Header,
  Param,
  ParseIntPipe,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import type { Run, RunEvent } from '@agents-hub/server-database';
import type { RunMediaItem } from '@agents-hub/shared';
import { LaunchRunDto } from './launch-run.dto';
import { ListRunsDto } from './list-runs.dto';
import { RunService, type GateResult, type RunDiff, type RunListResult } from './run.service';

@Controller('runs')
export class RunsController {
  constructor(private readonly runs: RunService) {}

  /** Launch a run; responds immediately with the created (running) run. */
  @Post()
  launch(@Body() dto: LaunchRunDto): Promise<Run> {
    return this.runs.launch(dto);
  }

  /**
   * List runs, newest first, as `{ items, total }`. Supports `status`,
   * `projectId`, `backendId` filters and `limit`/`offset` pagination.
   */
  @Get()
  list(@Query() query: ListRunsDto): Promise<RunListResult> {
    return this.runs.list(query);
  }

  @Get(':id')
  get(@Param('id') id: string): Promise<Run> {
    return this.runs.get(id);
  }

  /**
   * Incremental event fetch: returns events with seq > afterSeq.
   * Omit afterSeq (defaults to -1) for the full stream including seq=0.
   */
  @Get(':id/events')
  events(
    @Param('id') id: string,
    @Query('afterSeq', new DefaultValuePipe(-1), ParseIntPipe) afterSeq: number,
  ): Promise<RunEvent[]> {
    return this.runs.getEvents(id, afterSeq);
  }

  /** The run's diff patch + stats (404 if no diff artifact). */
  @Get(':id/diff')
  diff(@Param('id') id: string): Promise<RunDiff> {
    return this.runs.getDiff(id);
  }

  /** The run's review media (recorded video + screenshots); [] when none. */
  @Get(':id/media')
  media(@Param('id') id: string): Promise<RunMediaItem[]> {
    return this.runs.listMedia(id);
  }

  /** Stream a single media file inline (404 if missing / not this run's). */
  @Get(':id/media/:artifactId')
  async mediaFile(
    @Param('id') id: string,
    @Param('artifactId') artifactId: string,
  ): Promise<StreamableFile> {
    const { path, filename, contentType } = await this.runs.getMediaFile(id, artifactId);
    return new StreamableFile(createReadStream(path), {
      type: contentType,
      disposition: `inline; filename="${filename}"`,
    });
  }

  /** The run's on-disk JSONL event log as text (404 if absent). */
  @Get(':id/log')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  log(@Param('id') id: string): Promise<string> {
    return this.runs.getLog(id);
  }

  /** Dry-run the merge gate for a reviewed run (no merge). */
  @Get(':id/gate')
  gate(@Param('id') id: string): Promise<GateResult> {
    return this.runs.evaluateGate(id);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string): Promise<Run> {
    return this.runs.cancel(id);
  }

  /**
   * Approve a reviewed run. Evaluates the merge gate first; if it fails and
   * `force` is not set (query `?force=true` or body `{ force:true }`) responds
   * 422 with `{ message, reasons, testOutput? }` and does not merge.
   */
  @Post(':id/approve')
  approve(
    @Param('id') id: string,
    @Query('force') forceQuery?: string,
    @Body() body?: { force?: boolean },
  ): Promise<Run> {
    const force = forceQuery === 'true' || forceQuery === '1' || body?.force === true;
    return this.runs.approve(id, force);
  }

  @Post(':id/reject')
  reject(@Param('id') id: string): Promise<Run> {
    return this.runs.reject(id);
  }

  /**
   * Approve a two-step run's plan + spec: kicks off the implement phase in the
   * same worktree. Responds immediately with the run (now running the implement
   * phase). 400 if the run is not awaiting plan approval.
   */
  @Post(':id/approve-plan')
  approvePlan(@Param('id') id: string): Promise<Run> {
    return this.runs.approvePlan(id);
  }

  /** Reject a two-step run's plan: discard the worktree, mark the run rejected. */
  @Post(':id/reject-plan')
  rejectPlan(@Param('id') id: string): Promise<Run> {
    return this.runs.rejectPlan(id);
  }
}
