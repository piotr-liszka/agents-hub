import { IsOptional, IsString, MaxLength } from 'class-validator';

/** Body for POST /api/workflows/:id/launch — start a workflow run. */
export class LaunchWorkflowDto {
  /** Free-text prompt threaded into `{{input.prompt}}`. */
  @IsOptional()
  @IsString()
  @MaxLength(100_000)
  prompt?: string;

  /** The project to operate on (required for sequential/fan_out). */
  @IsOptional()
  @IsString()
  projectId?: string;
}
