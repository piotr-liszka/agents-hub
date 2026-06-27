import { Controller, ForbiddenException, Param, Post, Query, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { tokenMatches } from '@agents-hub/server-auth';
import type { Run } from '@agents-hub/server-database';
import { SchedulerService } from './scheduler.service';

/** Minimal structural view of the incoming HTTP request we read for auth. */
interface TriggerRequest {
  headers: Record<string, string | string[] | undefined>;
  ip?: string;
  socket?: { remoteAddress?: string };
}

/**
 * External-trigger seam for schedules. A webhook POST fires a schedule's
 * run-now (bypassing cron, respecting overlap policy).
 *
 * Auth: if `LOCAL_ACCESS_TOKEN` is set, the request must carry it via
 * `?token=` query or the `x-trigger-token` header. If it is unset, the call is
 * allowed only from loopback. This is deliberately simple — the external seam.
 */
@Controller('triggers')
export class TriggersController {
  constructor(
    private readonly scheduler: SchedulerService,
    private readonly config: ConfigService,
  ) {}

  @Post('schedules/:id')
  trigger(
    @Param('id') id: string,
    @Query('token') token: string | undefined,
    @Req() req: TriggerRequest,
  ): Promise<Run | null> {
    this.authorize(req, token);
    return this.scheduler.runNow(id);
  }

  /** Enforce token match (when configured) or loopback-only (when not). */
  private authorize(req: TriggerRequest, queryToken: string | undefined): void {
    const required = this.config.get<string>('LOCAL_ACCESS_TOKEN');
    if (required) {
      const header = req.headers['x-trigger-token'];
      const provided = queryToken ?? (Array.isArray(header) ? header[0] : header);
      if (!tokenMatches(provided, required)) {
        throw new ForbiddenException('Invalid trigger token');
      }
      return;
    }
    if (!this.isLoopback(req)) {
      throw new ForbiddenException('Trigger requires a loopback origin or a configured token');
    }
  }

  /** True when the request originates from a loopback address. */
  private isLoopback(req: TriggerRequest): boolean {
    const ip = req.ip ?? req.socket?.remoteAddress ?? '';
    return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip.startsWith('127.');
  }
}
