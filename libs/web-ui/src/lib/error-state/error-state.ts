import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * An inline error row. Wraps the global `.pad.error-text` styling used to
 * surface load / action failures in panels and tables.
 *
 * Usage:
 *   <ah-ui-error-state [message]="loadError()" />
 */
@Component({
  selector: 'ah-ui-error-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p class="pad error-text" role="alert">{{ message() }}</p>`,
})
export class AhUiErrorState {
  /** The error message to display. */
  readonly message = input.required<string>();
}
