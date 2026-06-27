import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

/**
 * The inline run spec a schedule carries — mirrors the launch dto minus
 * trigger/scheduleId (the scheduler injects those when it fires).
 */
export class ScheduleSpecDto {
  @IsString()
  projectId!: string;

  @IsString()
  backendId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100_000)
  prompt!: string;

  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsString()
  permissionMode?: string;

  @IsOptional()
  @IsString()
  permissionProfileId?: string;
}
