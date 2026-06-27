import { Pipe, PipeTransform } from '@angular/core';
import { relativeTime } from '@agents-hub/web-shared';

/**
 * Compact relative time as a pure pipe, e.g. `{{ run.createdAt | relativeTime }}`
 * → "3m ago" / "in 2h". Wraps `relativeTime` from web-shared.
 *
 * Pure (the default): re-evaluates only when its input reference changes. The
 * ISO timestamps it renders are immutable, so this is correct and cheap.
 */
@Pipe({ name: 'relativeTime' })
export class RelativeTimePipe implements PipeTransform {
  transform(iso: string | null | undefined): string {
    return relativeTime(iso);
  }
}
