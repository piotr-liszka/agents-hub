import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Schedule } from '@agents-hub/server-database';
import { ServerRunsModule } from '@agents-hub/server-runs';
import { SchedulerService } from './scheduler.service';
import { SchedulesController } from './schedules.controller';
import { TriggersController } from './triggers.controller';

/**
 * Cron-style recurring runs. `ScheduleModule.forRoot()` provides the
 * SchedulerRegistry the SchedulerService drives; ServerRunsModule supplies the
 * RunService used to launch scheduled runs.
 */
@Module({
  imports: [
    ScheduleModule.forRoot(),
    TypeOrmModule.forFeature([Schedule]),
    ServerRunsModule,
  ],
  controllers: [SchedulesController, TriggersController],
  providers: [SchedulerService],
  exports: [SchedulerService],
})
export class ServerSchedulesModule {}
