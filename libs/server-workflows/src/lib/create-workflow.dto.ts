import {
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { WorkflowConfig, WorkflowKind } from '@agents-hub/server-database';

/** Body for POST /api/workflows — define a reusable workflow template. */
export class CreateWorkflowDto {
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name!: string;

  @IsIn(['sequential', 'fan_out', 'cross_repo'])
  kind!: WorkflowKind;

  /** Kind-specific configuration (validated structurally by the service). */
  @IsObject()
  config!: WorkflowConfig;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsString()
  defaultBackendId?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  concurrencyLimit?: number;
}
