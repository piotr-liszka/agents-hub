import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { CORRELATION_ID_HEADER, getCorrelationId } from './correlation-id.middleware';

/** Minimal structural view of the express response we write through. */
interface ResLike {
  status(code: number): ResLike;
  setHeader(name: string, value: string): void;
  json(body: unknown): void;
}

/**
 * Global exception filter that:
 *  - passes through existing {@link HttpException} response bodies unchanged in
 *    shape (the 404s, the merge-gate 422 `{ message, reasons, testOutput }`,
 *    the 400 validation bodies, ...) but ADDS the request's `correlationId`;
 *  - for any unhandled / non-HTTP error, logs the full error + stack via the
 *    Nest {@link Logger} with the correlationId, and returns ONLY
 *    `{ message: 'Internal server error', correlationId }` — no stack or
 *    internal text leaks to the client.
 *
 * Registered globally via APP_FILTER. Uses the built-in Logger (no new dep).
 */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpException');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<ResLike>();
    const req = ctx.getRequest<unknown>();
    const correlationId = getCorrelationId(req);

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = this.withCorrelationId(exception.getResponse(), correlationId);
      // Surface 5xx HttpExceptions in the log too (still pass the body through).
      if (status >= HttpStatus.INTERNAL_SERVER_ERROR) {
        this.logger.error(
          `[${correlationId ?? '-'}] ${status} ${this.describe(exception)}`,
          exception.stack,
        );
      }
      this.send(res, status, body, correlationId);
      return;
    }

    // Unhandled / non-HTTP error: log full detail server-side, return a sanitized
    // body with only the correlationId so internal text never reaches the client.
    const err = exception instanceof Error ? exception : new Error(String(exception));
    this.logger.error(
      `[${correlationId ?? '-'}] Unhandled error: ${err.message}`,
      err.stack,
    );
    this.send(
      res,
      HttpStatus.INTERNAL_SERVER_ERROR,
      { message: 'Internal server error', ...(correlationId ? { correlationId } : {}) },
      correlationId,
    );
  }

  /**
   * Merge `correlationId` into an HttpException body. Object bodies (the common
   * Nest shape `{ statusCode, message, error }` and our custom 422 body) get the
   * field added; string/scalar bodies are wrapped as `{ message }` so the id
   * still travels.
   */
  private withCorrelationId(
    body: string | object,
    correlationId: string | undefined,
  ): object {
    const extra = correlationId ? { correlationId } : {};
    if (typeof body === 'string') {
      return { message: body, ...extra };
    }
    return { ...(body as object), ...extra };
  }

  private send(
    res: ResLike,
    status: number,
    body: object,
    correlationId: string | undefined,
  ): void {
    if (correlationId) res.setHeader(CORRELATION_ID_HEADER, correlationId);
    res.status(status).json(body);
  }

  private describe(exception: HttpException): string {
    const r = exception.getResponse();
    if (typeof r === 'string') return r;
    const m = (r as { message?: unknown }).message;
    if (Array.isArray(m)) return m.join('; ');
    return typeof m === 'string' ? m : exception.message;
  }
}
