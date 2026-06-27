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

/** Body for PATCH /api/schedules/:id — all fields optional. */
export class UpdateScheduleDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  cron?: string;

  @IsOptional()
  @IsString()
  timezone?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsIn(['skip', 'queue', 'cancel-previous'])
  overlapPolicy?: ScheduleOverlapPolicy;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ScheduleSpecDto)
  spec?: ScheduleSpecDto;
}
