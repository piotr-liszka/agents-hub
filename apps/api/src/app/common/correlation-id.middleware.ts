import { randomBytes } from 'node:crypto';
import { Injectable, type NestMiddleware } from '@nestjs/common';

/** Request header / response header carrying the per-request correlation id. */
export const CORRELATION_ID_HEADER = 'x-correlation-id';

/** Property name the id is stashed under on the request object. */
export const CORRELATION_ID_PROP = 'correlationId';

/** Minimal structural view of the req/res we touch (no @types/express dep). */
interface ReqLike {
  headers: Record<string, string | string[] | undefined>;
  [CORRELATION_ID_PROP]?: string;
}
interface ResLike {
  setHeader(name: string, value: string): void;
}
type NextLike = () => void;

/** Read the correlation id stashed on a request by this middleware (if any). */
export function getCorrelationId(req: unknown): string | undefined {
  if (req && typeof req === 'object' && CORRELATION_ID_PROP in req) {
    const v = (req as ReqLike)[CORRELATION_ID_PROP];
    return typeof v === 'string' ? v : undefined;
  }
  return undefined;
}

/** Mint a short, URL-safe correlation id (12 hex chars). */
function mintId(): string {
  return randomBytes(6).toString('hex');
}

/**
 * Attach a short correlation id to every request: honor an inbound
 * `x-correlation-id` if a caller already supplied one (so a tunnel/proxy can
 * thread its own id through), otherwise mint a fresh one. The id is stashed on
 * the request (for the exception filter + logs) and echoed back on the response
 * header so a client can correlate a failure with the server logs.
 */
@Injectable()
export class CorrelationIdMiddleware implements NestMiddleware {
  use(req: ReqLike, res: ResLike, next: NextLike): void {
    const inbound = req.headers[CORRELATION_ID_HEADER];
    const existing = Array.isArray(inbound) ? inbound[0] : inbound;
    const id = existing && existing.trim() ? existing.trim() : mintId();
    req[CORRELATION_ID_PROP] = id;
    res.setHeader(CORRELATION_ID_HEADER, id);
    next();
  }
}
