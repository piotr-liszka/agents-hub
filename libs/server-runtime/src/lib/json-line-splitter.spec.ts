import { describe, expect, it } from 'vitest';
import { JsonLineSplitter } from './json-line-splitter';

describe('JsonLineSplitter', () => {
  it('returns complete lines from a single chunk', () => {
    const splitter = new JsonLineSplitter();
    expect(splitter.push('a\nb\nc\n')).toEqual(['a', 'b', 'c']);
  });

  it('buffers a partial line across chunks until a newline arrives', () => {
    const splitter = new JsonLineSplitter();
    expect(splitter.push('{"hel')).toEqual([]);
    expect(splitter.push('lo":1}')).toEqual([]);
    expect(splitter.push('\n')).toEqual(['{"hello":1}']);
  });

  it('splits a line whose newline lands in a later chunk', () => {
    const splitter = new JsonLineSplitter();
    expect(splitter.push('first')).toEqual([]);
    expect(splitter.push('-rest\nsecond')).toEqual(['first-rest']);
    expect(splitter.push('\n')).toEqual(['second']);
  });

  it('strips a trailing \\r so CRLF terminators yield clean lines', () => {
    const splitter = new JsonLineSplitter();
    expect(splitter.push('a\r\nb\r\n')).toEqual(['a', 'b']);
  });

  it('handles CRLF split across chunk boundaries', () => {
    const splitter = new JsonLineSplitter();
    expect(splitter.push('line\r')).toEqual([]);
    expect(splitter.push('\nnext')).toEqual(['line']);
    expect(splitter.flush()).toBe('next');
  });

  it('drops empty lines (including blank CRLF lines)', () => {
    const splitter = new JsonLineSplitter();
    expect(splitter.push('a\n\n\r\nb\n')).toEqual(['a', 'b']);
  });

  it('accepts Buffer chunks and decodes them as utf8', () => {
    const splitter = new JsonLineSplitter();
    expect(splitter.push(Buffer.from('x\ny', 'utf8'))).toEqual(['x']);
    expect(splitter.flush()).toBe('y');
  });

  it('flush returns the buffered tail and clears it', () => {
    const splitter = new JsonLineSplitter();
    expect(splitter.push('done\ntail')).toEqual(['done']);
    expect(splitter.flush()).toBe('tail');
    // Buffer is cleared, so a second flush yields null.
    expect(splitter.flush()).toBeNull();
  });

  it('flush strips a trailing \\r from the tail', () => {
    const splitter = new JsonLineSplitter();
    splitter.push('tail\r');
    expect(splitter.flush()).toBe('tail');
  });

  it('flush returns null when nothing is buffered', () => {
    const splitter = new JsonLineSplitter();
    expect(splitter.push('a\n')).toEqual(['a']);
    expect(splitter.flush()).toBeNull();
  });
});
