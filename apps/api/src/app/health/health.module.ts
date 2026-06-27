import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentBackend, Project } from '@agents-hub/server-database';
import { HealthController } from './health.controller';

@Module({
  imports: [TypeOrmModule.forFeature([AgentBackend, Project])],
  controllers: [HealthController],
})
export class HealthModule {}
