import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * A neutral "nothing here yet" row. Wraps the global `.pad.hint` styling used
 * for empty lists/tables. Pass a [message] or project richer content.
 *
 * Usage:
 *   <ah-ui-empty-state message="No runs match these filters." />
 *   <ah-ui-empty-state>No backends — run <code>pnpm db:seed</code>.</ah-ui-empty-state>
 */
@Component({
  selector: 'ah-ui-empty-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<p class="pad hint"><ng-content>{{ message() }}</ng-content></p>`,
})
export class AhUiEmptyState {
  /** Text shown when no content is projected. */
  readonly message = input('');
}
