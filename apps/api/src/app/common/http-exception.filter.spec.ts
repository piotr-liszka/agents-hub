import {
  type ArgumentsHost,
  BadRequestException,
  HttpException,
  HttpStatus,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { CORRELATION_ID_HEADER, CORRELATION_ID_PROP } from './correlation-id.middleware';
import { HttpExceptionFilter } from './http-exception.filter';

/**
 * Build a fake ArgumentsHost wrapping a vi.fn-backed response and a request
 * carrying the given correlation id (or none). Returns the host plus the spies
 * so tests can assert status/json/header calls.
 */
function makeHost(correlationId?: string) {
  const json = vi.fn();
  const status = vi.fn(() => ({ json }));
  const setHeader = vi.fn();
  const res = { status, json, setHeader };
  const req = correlationId ? { [CORRELATION_ID_PROP]: correlationId } : {};
  const host = {
    switchToHttp: () => ({
      getResponse: <T>() => res as unknown as T,
      getRequest: <T>() => req as unknown as T,
    }),
  } as unknown as ArgumentsHost;
  return { host, status, json, setHeader };
}

describe('HttpExceptionFilter', () => {
  let filter: HttpExceptionFilter;

  beforeEach(() => {
    filter = new HttpExceptionFilter();
    // Silence the Nest logger so error-path tests don't spam output.
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  describe('HttpException with a string body', () => {
    it('wraps the string as { message } and adds correlationId', () => {
      const { host, status, json, setHeader } = makeHost('cid-1');
      // A raw HttpException with a string response yields a scalar body (a
      // NotFoundException(...) would serialize to an object body instead).
      filter.catch(new HttpException('nope', HttpStatus.NOT_FOUND), host);

      expect(status).toHaveBeenCalledWith(HttpStatus.NOT_FOUND);
      expect(json).toHaveBeenCalledWith({ message: 'nope', correlationId: 'cid-1' });
      expect(setHeader).toHaveBeenCalledWith(CORRELATION_ID_HEADER, 'cid-1');
    });
  });

  describe('HttpException with an object body', () => {
    it('passes the object through unchanged in shape but adds correlationId', () => {
      const { host, status, json } = makeHost('cid-2');
      // Nest's default validation body shape.
      const ex = new BadRequestException({
        statusCode: 400,
        message: ['name must be a string'],
        error: 'Bad Request',
      });

      filter.catch(ex, host);

      expect(status).toHaveBeenCalledWith(HttpStatus.BAD_REQUEST);
      expect(json).toHaveBeenCalledWith({
        statusCode: 400,
        message: ['name must be a string'],
        error: 'Bad Request',
        correlationId: 'cid-2',
      });
    });

    it('preserves a custom 422 merge-gate body shape', () => {
      const { host, json } = makeHost('cid-3');
      const ex = new HttpException(
        { message: 'merge blocked', reasons: ['denyGlob'], testOutput: 'x' },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );

      filter.catch(ex, host);

      expect(json).toHaveBeenCalledWith({
        message: 'merge blocked',
        reasons: ['denyGlob'],
        testOutput: 'x',
        correlationId: 'cid-3',
      });
    });

    it('omits correlationId when none is present on the request', () => {
      const { host, json, setHeader } = makeHost(undefined);

      filter.catch(new NotFoundException('nope'), host);

      // Nest's object body is passed through unchanged, with no correlationId.
      expect(json).toHaveBeenCalledWith({
        statusCode: 404,
        message: 'nope',
        error: 'Not Found',
      });
      // No id → no response header written.
      expect(setHeader).not.toHaveBeenCalled();
    });
  });

  describe('5xx HttpException', () => {
    it('logs the error and still passes the body through', () => {
      const errSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { host, status, json } = makeHost('cid-5');
      const ex = new HttpException('boom', HttpStatus.INTERNAL_SERVER_ERROR);

      filter.catch(ex, host);

      expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
      expect(json).toHaveBeenCalledWith({ message: 'boom', correlationId: 'cid-5' });
      expect(errSpy).toHaveBeenCalled();
    });

    it('joins an array message when describing a 5xx object body in the log', () => {
      const errSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { host, json } = makeHost('cid-6');
      const ex = new HttpException(
        { message: ['a failed', 'b failed'], error: 'Server Error' },
        HttpStatus.BAD_GATEWAY,
      );

      filter.catch(ex, host);

      // Object body still passes through with correlationId added...
      expect(json).toHaveBeenCalledWith({
        message: ['a failed', 'b failed'],
        error: 'Server Error',
        correlationId: 'cid-6',
      });
      // ...and the log line joins the array message via describe().
      expect(errSpy).toHaveBeenCalledWith(
        expect.stringContaining('a failed; b failed'),
        expect.anything(),
      );
    });

    it('falls back to exception.message when a 5xx object body has no string message', () => {
      const errSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { host } = makeHost('cid-7');
      const ex = new HttpException({ error: 'opaque', code: 42 }, HttpStatus.INTERNAL_SERVER_ERROR);

      filter.catch(ex, host);

      expect(errSpy).toHaveBeenCalledWith(expect.stringContaining(ex.message), expect.anything());
    });
  });

  describe('non-HTTP / unhandled error', () => {
    it('logs full detail and returns a sanitized 500 with no stack leak', () => {
      const errSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { host, status, json, setHeader } = makeHost('cid-x');
      const boom = new Error('db connection refused: secret-host:5432');

      filter.catch(boom, host);

      expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
      // Only the sanitized message + correlationId reach the client.
      expect(json).toHaveBeenCalledWith({
        message: 'Internal server error',
        correlationId: 'cid-x',
      });
      const body = json.mock.calls[0][0] as Record<string, unknown>;
      expect(body).not.toHaveProperty('stack');
      // The real error message/stack must not appear in the client body.
      expect(JSON.stringify(body)).not.toContain('secret-host');
      expect(setHeader).toHaveBeenCalledWith(CORRELATION_ID_HEADER, 'cid-x');
      // The full error (with stack) is logged server-side.
      expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('Unhandled error'), boom.stack);
    });

    it('coerces a non-Error throw into a sanitized 500', () => {
      const { host, status, json } = makeHost(undefined);

      filter.catch('a bare string', host);

      expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
      // No correlationId on the request → body carries only the message.
      expect(json).toHaveBeenCalledWith({ message: 'Internal server error' });
    });
  });
});
