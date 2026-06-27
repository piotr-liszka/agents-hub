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
import type { Run, Schedule } from '@agents-hub/server-database';
import { CreateScheduleDto } from './create-schedule.dto';
import { UpdateScheduleDto } from './update-schedule.dto';
import { SchedulerService } from './scheduler.service';

@Controller('schedules')
export class SchedulesController {
  constructor(private readonly scheduler: SchedulerService) {}

  /** Create a recurring run. 400 if the cron expression is invalid. */
  @Post()
  create(@Body() dto: CreateScheduleDto): Promise<Schedule> {
    return this.scheduler.create(dto);
  }

  /** List schedules, newest first, each with a computed nextRunAt. */
  @Get()
  list(): Promise<Schedule[]> {
    return this.scheduler.list();
  }

  @Get(':id')
  get(@Param('id') id: string): Promise<Schedule> {
    return this.scheduler.get(id);
  }

  /** Update fields (incl. enabled/cron/spec/overlapPolicy) and re-register. */
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateScheduleDto): Promise<Schedule> {
    return this.scheduler.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id') id: string): Promise<void> {
    await this.scheduler.remove(id);
  }

  /**
   * Trigger a schedule immediately (bypasses cron, respects overlap policy).
   * Returns the launched run, or null when overlap policy skipped it.
   */
  @Post(':id/run-now')
  runNow(@Param('id') id: string): Promise<Run | null> {
    return this.scheduler.runNow(id);
  }
}
