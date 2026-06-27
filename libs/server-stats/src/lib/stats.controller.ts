import { Controller, Get } from '@nestjs/common';
import { StatsService, type Stats } from './stats.service';

@Controller('stats')
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  /** Aggregate run statistics for the dashboard. */
  @Get()
  get(): Promise<Stats> {
    return this.stats.get();
  }
}
