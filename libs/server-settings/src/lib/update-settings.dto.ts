import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import type { IsolationMode } from '@agents-hub/server-database';

/** Validated shape of the {@link Settings.mergeGate} jsonb column. */
export class MergeGateDto {
  @IsBoolean()
  runTests!: boolean;

  @IsOptional()
  @IsString()
  testCommand?: string;

  @IsArray()
  @IsString({ each: true })
  denyGlobs!: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  maxFiles?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  maxInsertions?: number;
}

export class UpdateSettingsDto {
  @IsOptional()
  @IsString()
  defaultBackendId?: string | null;

  @IsOptional()
  @IsString()
  worktreesRoot?: string;

  @IsOptional()
  @IsString()
  runsRoot?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  projectRoots?: string[];

  @IsOptional()
  @IsString()
  defaultPermissionProfile?: string;

  // --- Two-step workflow: per-step defaults ------------------------------

  /** Backend for the plan + spec step (null → defaultBackendId). */
  @IsOptional()
  @IsString()
  planBackendId?: string | null;

  /** Model for the plan + spec step (null → the backend's defaultModel). */
  @IsOptional()
  @IsString()
  planModel?: string | null;

  /** Permission profile applied to the plan + spec step. */
  @IsOptional()
  @IsString()
  planPermissionProfile?: string;

  /** Backend for the implement + test step (null → defaultBackendId). */
  @IsOptional()
  @IsString()
  implementBackendId?: string | null;

  /** Model for the implement + test step (null → the backend's defaultModel). */
  @IsOptional()
  @IsString()
  implementModel?: string | null;

  /** Permission profile applied to the implement + test step. */
  @IsOptional()
  @IsString()
  implementPermissionProfile?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  concurrencyLimit?: number;

  @IsOptional()
  @IsString()
  theme?: string;

  // --- Phase 5: safety caps + gates + isolation --------------------------

  /** Max wall-clock seconds before a run is force-cancelled. */
  @IsOptional()
  @IsInt()
  @Min(1)
  maxWallClockSec?: number;

  /** Max cumulative USD cost before a run is cancelled. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  maxCostUsd?: number;

  /** Merge gate evaluated on approve before merging the worktree. */
  @IsOptional()
  @ValidateNested()
  @Type(() => MergeGateDto)
  mergeGate?: MergeGateDto;

  /** Where runs execute by default: host git worktree, or Docker container. */
  @IsOptional()
  @IsIn(['worktree', 'docker'])
  isolationMode?: IsolationMode;
}
