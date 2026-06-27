import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type { RunMode } from '@agents-hub/shared';

/** Body for POST /api/runs — launch a new agent run. */
export class LaunchRunDto {
  @IsString()
  projectId!: string;

  @IsString()
  backendId!: string;

  /**
   * Run structure. `'single'` (default) is a one-shot run. `'two_step'` runs the
   * plan + spec phase first (settling to `awaiting_plan_approval`); approving the
   * plan then runs the implement + test phase. For two-step runs `backendId` /
   * `model` are the plan phase's; the implement phase resolves from Settings.
   */
  @IsOptional()
  @IsIn(['single', 'two_step'])
  mode?: RunMode;

  @IsString()
  @MinLength(1)
  @MaxLength(100_000)
  prompt!: string;

  /**
   * Model override; falls back to the backend default when omitted. Constrained
   * to model-name characters (and must not start with `-`) as defense in depth:
   * it flows into the agent CLI argv as the value of `--model`.
   */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/, {
    message: 'model contains invalid characters',
  })
  model?: string;

  /**
   * Permission mode handed to the CLI. SAFE by default (plan for claude,
   * default otherwise). 'acceptEdits' auto-approves edits — only safe inside
   * the isolated worktree, and only ever set explicitly by the caller.
   */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z][A-Za-z_]*$/, {
    message: 'permissionMode contains invalid characters',
  })
  permissionMode?: string;

  /**
   * Optional permission profile to apply. When set, the profile's
   * permissionMode overrides the raw `permissionMode` above and is persisted
   * onto the run.
   */
  @IsOptional()
  @IsString()
  permissionProfileId?: string;

  /**
   * Per-run override of the wall-clock cap (seconds). When omitted the guest
   * Settings value (`maxWallClockSec`) applies. On expiry the run is cancelled
   * and marked failed with `timed_out (Ns)`.
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  maxWallClockSec?: number;

  /**
   * Per-run override of the cost cap (USD). When omitted the guest Settings
   * value (`maxCostUsd`) applies. When cumulative cost exceeds it the run is
   * cancelled and marked failed with `cost_exceeded ($X)`.
   */
  @IsOptional()
  @IsNumber()
  @Min(0)
  maxCostUsd?: number;
}
