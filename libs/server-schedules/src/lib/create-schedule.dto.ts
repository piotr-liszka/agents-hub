import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import type { ScheduleOverlapPolicy } from '@agents-hub/server-database';
import { ScheduleSpecDto } from './schedule-spec.dto';

/** Body for POST /api/schedules — define a recurring run. */
export class CreateScheduleDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name!: string;

  /** Standard 5- or 6-field cron expression (validated against `cron`). */
  @IsString()
  @MinLength(1)
  cron!: string;

  /** IANA timezone; defaults to 'UTC' when omitted. */
  @IsOptional()
  @IsString()
  timezone?: string;

  /** Whether the schedule is registered + allowed to fire; defaults true. */
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  /** Behaviour when firing while a prior spawned run is still active. */
  @IsOptional()
  @IsIn(['skip', 'queue', 'cancel-previous'])
  overlapPolicy?: ScheduleOverlapPolicy;

  /** The inline run spec used to build the launch dto when this fires. */
  @IsObject()
  @ValidateNested()
  @Type(() => ScheduleSpecDto)
  spec!: ScheduleSpecDto;
}
