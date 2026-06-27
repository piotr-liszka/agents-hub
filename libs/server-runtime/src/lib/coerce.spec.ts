import { describe, expect, it } from 'vitest';
import { asBoolean, asNumber, asRecord, asString, asStringArray } from './coerce';

describe('coerce helpers', () => {
  describe('asString', () => {
    it('returns the value for strings (including empty)', () => {
      expect(asString('hello')).toBe('hello');
      expect(asString('')).toBe('');
    });

    it('returns undefined for non-strings', () => {
      expect(asString(1)).toBeUndefined();
      expect(asString(true)).toBeUndefined();
      expect(asString(null)).toBeUndefined();
      expect(asString(undefined)).toBeUndefined();
      expect(asString({})).toBeUndefined();
      expect(asString(['a'])).toBeUndefined();
    });
  });

  describe('asNumber', () => {
    it('returns finite numbers (including 0 and negatives)', () => {
      expect(asNumber(0)).toBe(0);
      expect(asNumber(42)).toBe(42);
      expect(asNumber(-3.5)).toBe(-3.5);
    });

    it('rejects non-finite numbers', () => {
      expect(asNumber(NaN)).toBeUndefined();
      expect(asNumber(Infinity)).toBeUndefined();
      expect(asNumber(-Infinity)).toBeUndefined();
    });

    it('returns undefined for non-numbers', () => {
      expect(asNumber('5')).toBeUndefined();
      expect(asNumber(null)).toBeUndefined();
      expect(asNumber(undefined)).toBeUndefined();
      expect(asNumber(true)).toBeUndefined();
      expect(asNumber({})).toBeUndefined();
    });
  });

  describe('asBoolean', () => {
    it('returns booleans as-is', () => {
      expect(asBoolean(true)).toBe(true);
      expect(asBoolean(false)).toBe(false);
    });

    it('returns undefined for non-booleans', () => {
      expect(asBoolean(0)).toBeUndefined();
      expect(asBoolean('true')).toBeUndefined();
      expect(asBoolean(null)).toBeUndefined();
      expect(asBoolean(undefined)).toBeUndefined();
    });
  });

  describe('asRecord', () => {
    it('returns plain objects', () => {
      const obj = { a: 1 };
      expect(asRecord(obj)).toBe(obj);
      expect(asRecord({})).toEqual({});
    });

    it('returns undefined for arrays, null, and primitives', () => {
      expect(asRecord(['a'])).toBeUndefined();
      expect(asRecord(null)).toBeUndefined();
      expect(asRecord(undefined)).toBeUndefined();
      expect(asRecord('x')).toBeUndefined();
      expect(asRecord(5)).toBeUndefined();
    });
  });

  describe('asStringArray', () => {
    it('returns arrays of all-strings (including empty)', () => {
      expect(asStringArray([])).toEqual([]);
      expect(asStringArray(['a', 'b'])).toEqual(['a', 'b']);
    });

    it('returns undefined when any element is not a string', () => {
      expect(asStringArray(['a', 1])).toBeUndefined();
      expect(asStringArray([null])).toBeUndefined();
      expect(asStringArray([{}])).toBeUndefined();
    });

    it('returns undefined for non-arrays', () => {
      expect(asStringArray('a')).toBeUndefined();
      expect(asStringArray(null)).toBeUndefined();
      expect(asStringArray(undefined)).toBeUndefined();
      expect(asStringArray({ 0: 'a' })).toBeUndefined();
    });
  });
});
