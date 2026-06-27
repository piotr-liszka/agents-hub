import {
  CORRELATION_ID_HEADER,
  CORRELATION_ID_PROP,
  CorrelationIdMiddleware,
  getCorrelationId,
} from './correlation-id.middleware';

/** Build a fake req/res/next trio with vi.fn-backed res methods. */
function harness(headers: Record<string, string | string[] | undefined> = {}) {
  const req: Record<string, unknown> = { headers };
  const res = { setHeader: vi.fn() };
  const next = vi.fn();
  return { req, res, next };
}

describe('CorrelationIdMiddleware', () => {
  let mw: CorrelationIdMiddleware;

  beforeEach(() => {
    mw = new CorrelationIdMiddleware();
  });

  it('honors an inbound string x-correlation-id', () => {
    const { req, res, next } = harness({ [CORRELATION_ID_HEADER]: 'abc123' });

    mw.use(req as never, res as never, next);

    expect(req[CORRELATION_ID_PROP]).toBe('abc123');
    expect(res.setHeader).toHaveBeenCalledWith(CORRELATION_ID_HEADER, 'abc123');
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('honors the first element when the header arrives as an array', () => {
    const { req, res, next } = harness({
      [CORRELATION_ID_HEADER]: ['first', 'second'],
    });

    mw.use(req as never, res as never, next);

    expect(req[CORRELATION_ID_PROP]).toBe('first');
    expect(res.setHeader).toHaveBeenCalledWith(CORRELATION_ID_HEADER, 'first');
  });

  it('trims a padded inbound id', () => {
    const { req, res } = harness({ [CORRELATION_ID_HEADER]: '  padded  ' });

    mw.use(req as never, res as never, vi.fn());

    expect(req[CORRELATION_ID_PROP]).toBe('padded');
  });

  it('mints a fresh 12-hex-char id when the header is absent', () => {
    const { req, res, next } = harness({});

    mw.use(req as never, res as never, next);

    const id = req[CORRELATION_ID_PROP] as string;
    expect(id).toMatch(/^[0-9a-f]{12}$/);
    expect(res.setHeader).toHaveBeenCalledWith(CORRELATION_ID_HEADER, id);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('mints a fresh id when the inbound header is blank/whitespace', () => {
    const { req } = harness({ [CORRELATION_ID_HEADER]: '   ' });

    mw.use(req as never, { setHeader: vi.fn() } as never, vi.fn());

    expect(req[CORRELATION_ID_PROP]).toMatch(/^[0-9a-f]{12}$/);
  });

  it('mints distinct ids across requests', () => {
    const a = harness({});
    const b = harness({});

    mw.use(a.req as never, a.res as never, a.next);
    mw.use(b.req as never, b.res as never, b.next);

    expect(a.req[CORRELATION_ID_PROP]).not.toBe(b.req[CORRELATION_ID_PROP]);
  });
});

describe('getCorrelationId', () => {
  it('reads a string id stashed on the request', () => {
    expect(getCorrelationId({ [CORRELATION_ID_PROP]: 'xyz' })).toBe('xyz');
  });

  it('returns undefined when the stashed value is not a string', () => {
    expect(getCorrelationId({ [CORRELATION_ID_PROP]: 123 })).toBeUndefined();
  });

  it('returns undefined when the prop is absent', () => {
    expect(getCorrelationId({ headers: {} })).toBeUndefined();
  });

  it('returns undefined for non-object inputs', () => {
    expect(getCorrelationId(undefined)).toBeUndefined();
    expect(getCorrelationId(null)).toBeUndefined();
    expect(getCorrelationId('a string')).toBeUndefined();
  });
});
