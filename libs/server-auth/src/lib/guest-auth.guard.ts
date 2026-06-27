import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { GUEST_PRINCIPAL } from './principal';
import { tokenMatches } from './token';

/**
 * Guest-mode auth (the hermes/openclaw model): no login required.
 * - On pure loopback, every request is the guest principal.
 * - If LOCAL_ACCESS_TOKEN is set (for tunnel/non-loopback access), the request
 *   must carry it via `x-access-token` header or `?token=` query param.
 *
 * This sits on the same guard seam where a real auth provider would later plug in.
 */
@Injectable()
export class GuestAuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest();
    const required = process.env['LOCAL_ACCESS_TOKEN'];

    if (required) {
      const provided = req.headers?.['x-access-token'] ?? req.query?.['token'];
      if (!tokenMatches(provided, required)) {
        throw new UnauthorizedException('Invalid local access token');
      }
    }

    req.principal = GUEST_PRINCIPAL;
    return true;
  }
}
