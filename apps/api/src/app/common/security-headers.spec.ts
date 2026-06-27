import { describe, expect, it, vi } from 'vitest';
import { SECURITY_HEADERS, securityHeaders } from './security-headers';

describe('securityHeaders', () => {
  it('sets every security header and calls next()', () => {
    const setHeader = vi.fn();
    const next = vi.fn();

    securityHeaders({}, { setHeader }, next);

    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      expect(setHeader).toHaveBeenCalledWith(name, value);
    }
    expect(next).toHaveBeenCalledOnce();
  });

  it('denies framing and suppresses the referrer (clickjacking + token-leak hardening)', () => {
    expect(SECURITY_HEADERS['X-Frame-Options']).toBe('DENY');
    expect(SECURITY_HEADERS['Referrer-Policy']).toBe('no-referrer');
    expect(SECURITY_HEADERS['X-Content-Type-Options']).toBe('nosniff');
  });
});
