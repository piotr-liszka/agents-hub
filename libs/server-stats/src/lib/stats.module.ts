import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentBackend, Run } from '@agents-hub/server-database';
import { StatsController } from './stats.controller';
import { StatsService } from './stats.service';

@Module({
  imports: [TypeOrmModule.forFeature([Run, AgentBackend])],
  controllers: [StatsController],
  providers: [StatsService],
})
export class ServerStatsModule {}
