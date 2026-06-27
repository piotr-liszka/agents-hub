import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  Validate,
  ValidateIf,
  ValidateNested,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';
import type { ProjectPreview } from '@agents-hub/shared';

/** True for loopback host names — the only place the recorder may navigate to. */
export function isLoopbackUrlHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h === '::1' || h === '127.0.0.1' || /^127\./.test(h);
}

/**
 * Constrains the preview URL to a loopback host. The recorder boots the
 * project's own dev server and navigates Chromium to this URL, so an external
 * host would be an SSRF primitive (e.g. cloud metadata at 169.254.169.254, or
 * an internal service) whose rendered page is then saved as a run artifact.
 */
@ValidatorConstraint({ name: 'isLoopbackUrl', async: false })
export class IsLoopbackUrlConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (typeof value !== 'string') {
      return false;
    }
    try {
      const url = new URL(value);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return false;
      }
      return isLoopbackUrlHost(url.hostname);
    } catch {
      return false;
    }
  }

  defaultMessage(): string {
    return 'url must point to a loopback host (localhost, 127.0.0.1, or ::1)';
  }
}

/** Validated shape of the {@link Project.preview} config. */
export class ProjectPreviewDto implements ProjectPreview {
  /** Shell command that starts the app, run with the worktree as its cwd. */
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  cmd!: string;

  /** URL the recorder navigates to + polls for readiness (loopback only). */
  @IsString()
  @MaxLength(2000)
  @Matches(/^https?:\/\//i, { message: 'url must be an http(s) URL' })
  @Validate(IsLoopbackUrlConstraint)
  url!: string;

  /** Max ms to wait for the URL to respond before giving up (1s–10m). */
  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(600_000)
  readyTimeoutMs?: number;
}

/**
 * Body for `PATCH /api/projects/:id/preview`. `preview: null` clears the config
 * (recording is then skipped for the project); an object sets it.
 */
export class UpdateProjectPreviewDto {
  @ValidateIf((o) => o.preview !== null)
  @ValidateNested()
  @Type(() => ProjectPreviewDto)
  preview!: ProjectPreviewDto | null;
}
