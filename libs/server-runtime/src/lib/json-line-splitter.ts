/**
 * Splits an arbitrary stream of Buffer/string chunks into complete,
 * newline-terminated lines. Trailing partial lines are buffered until the
 * next chunk completes them.
 *
 * It is intentionally dumb: it NEVER parses JSON and NEVER throws on bad
 * input. Callers JSON.parse() each returned line inside their own try/catch
 * and route failures to a `raw` event.
 */
export class JsonLineSplitter {
  private buffer = '';

  /**
   * Feed a chunk. Returns the complete lines that became available, with
   * trailing `\r` stripped (handles CRLF). Empty lines are dropped.
   */
  push(chunk: Buffer | string): string[] {
    this.buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');

    const lines: string[] = [];
    let newlineIdx: number;
    // Consume every complete line currently in the buffer.
    while ((newlineIdx = this.buffer.indexOf('\n')) !== -1) {
      let line = this.buffer.slice(0, newlineIdx);
      this.buffer = this.buffer.slice(newlineIdx + 1);
      if (line.endsWith('\r')) {
        line = line.slice(0, -1);
      }
      if (line.length > 0) {
        lines.push(line);
      }
    }
    return lines;
  }

  /**
   * Returns any buffered tail (a final line not terminated by `\n`) and
   * clears the buffer. Returns null when there is nothing pending.
   */
  flush(): string | null {
    let tail = this.buffer;
    this.buffer = '';
    if (tail.endsWith('\r')) {
      tail = tail.slice(0, -1);
    }
    return tail.length > 0 ? tail : null;
  }
}
