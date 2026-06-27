import { UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { afterEach, describe, expect, it } from 'vitest';
import { GUEST_PRINCIPAL } from './principal';
import { GuestAuthGuard } from './guest-auth.guard';

/** Build a minimal ExecutionContext wrapping the given request object. */
function ctx(req: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
}

describe('GuestAuthGuard', () => {
  const guard = new GuestAuthGuard();
  const original = process.env['LOCAL_ACCESS_TOKEN'];

  afterEach(() => {
    if (original === undefined) {
      delete process.env['LOCAL_ACCESS_TOKEN'];
    } else {
      process.env['LOCAL_ACCESS_TOKEN'] = original;
    }
  });

  it('allows any request and sets the guest principal when no token is configured (loopback)', () => {
    delete process.env['LOCAL_ACCESS_TOKEN'];
    const req: Record<string, unknown> = { headers: {} };
    expect(guard.canActivate(ctx(req))).toBe(true);
    expect(req['principal']).toBe(GUEST_PRINCIPAL);
  });

  it('accepts a matching x-access-token header when a token is configured', () => {
    process.env['LOCAL_ACCESS_TOKEN'] = 'sekret';
    const req: Record<string, unknown> = { headers: { 'x-access-token': 'sekret' } };
    expect(guard.canActivate(ctx(req))).toBe(true);
    expect(req['principal']).toBe(GUEST_PRINCIPAL);
  });

  it('accepts a matching ?token= query param', () => {
    process.env['LOCAL_ACCESS_TOKEN'] = 'sekret';
    expect(guard.canActivate(ctx({ headers: {}, query: { token: 'sekret' } }))).toBe(true);
  });

  it('rejects a missing token when one is configured', () => {
    process.env['LOCAL_ACCESS_TOKEN'] = 'sekret';
    expect(() => guard.canActivate(ctx({ headers: {} }))).toThrow(UnauthorizedException);
  });

  it('rejects a wrong token when one is configured', () => {
    process.env['LOCAL_ACCESS_TOKEN'] = 'sekret';
    expect(() => guard.canActivate(ctx({ headers: { 'x-access-token': 'wrong' } }))).toThrow(
      UnauthorizedException,
    );
  });
});
