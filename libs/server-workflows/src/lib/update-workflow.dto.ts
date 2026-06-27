import {
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { WorkflowConfig } from '@agents-hub/server-database';

/** Body for PATCH /api/workflows/:id — partial template update. */
export class UpdateWorkflowDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsObject()
  config?: WorkflowConfig;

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
