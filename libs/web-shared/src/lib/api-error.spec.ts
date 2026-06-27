import { describe, expect, it } from 'vitest';
import { apiErrorMessage } from './api-error';

describe('apiErrorMessage', () => {
  it('joins an array `error.message` (validation messages) with "; "', () => {
    const e = { error: { message: ['name must not be empty', 'id is required'] } };
    expect(apiErrorMessage(e)).toBe('name must not be empty; id is required');
  });

  it('returns a string `error.message` as-is', () => {
    const e = { error: { message: 'Project not found' } };
    expect(apiErrorMessage(e)).toBe('Project not found');
  });

  it('falls back to the transport `message` when there is no `error.message`', () => {
    const e = { message: 'Http failure response: 0 Unknown Error' };
    expect(apiErrorMessage(e)).toBe('Http failure response: 0 Unknown Error');
  });

  it('falls back to the transport `message` when `error.message` is empty', () => {
    const e = { error: { message: '' }, message: 'transport boom' };
    expect(apiErrorMessage(e)).toBe('transport boom');
  });

  it('stringifies a plain string error', () => {
    expect(apiErrorMessage('boom')).toBe('boom');
  });

  it('uses String(e) as the last-resort fallback', () => {
    expect(apiErrorMessage(null)).toBe('null');
    expect(apiErrorMessage(undefined)).toBe('undefined');
    expect(apiErrorMessage(42)).toBe('42');
    expect(apiErrorMessage({})).toBe('[object Object]');
  });

  it('coerces a non-string transport `message` via String()', () => {
    const e = { message: 503 };
    expect(apiErrorMessage(e)).toBe('503');
  });
});
