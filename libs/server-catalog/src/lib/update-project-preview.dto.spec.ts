import { describe, expect, it } from 'vitest';
import { IsLoopbackUrlConstraint, isLoopbackUrlHost } from './update-project-preview.dto';

describe('preview URL loopback validation', () => {
  const constraint = new IsLoopbackUrlConstraint();

  it('accepts loopback URLs', () => {
    expect(constraint.validate('http://localhost:4200')).toBe(true);
    expect(constraint.validate('http://127.0.0.1:3000/app')).toBe(true);
    expect(constraint.validate('http://127.1.2.3:8080')).toBe(true);
    expect(constraint.validate('http://[::1]:5000')).toBe(true);
    expect(constraint.validate('https://localhost')).toBe(true);
  });

  it('rejects non-loopback hosts (SSRF targets)', () => {
    expect(constraint.validate('http://169.254.169.254/latest/meta-data/')).toBe(false);
    expect(constraint.validate('http://internal.service.local')).toBe(false);
    expect(constraint.validate('http://10.0.0.5')).toBe(false);
    expect(constraint.validate('http://example.com')).toBe(false);
  });

  it('rejects non-http(s), malformed, and non-string values', () => {
    expect(constraint.validate('file:///etc/passwd')).toBe(false);
    expect(constraint.validate('not a url')).toBe(false);
    expect(constraint.validate(123)).toBe(false);
  });

  it('isLoopbackUrlHost handles bracketed IPv6 and case', () => {
    expect(isLoopbackUrlHost('[::1]')).toBe(true);
    expect(isLoopbackUrlHost('LOCALHOST')).toBe(true);
    expect(isLoopbackUrlHost('8.8.8.8')).toBe(false);
  });
});
