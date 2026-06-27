import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * A titled content panel. Wraps the global `.panel` + `.panel > h2` pattern:
 * a card with an uppercase header and projected body content.
 *
 * Usage:
 *   <ah-ui-panel title="Agent backends">
 *     <ul class="list">…</ul>
 *   </ah-ui-panel>
 */
@Component({
  selector: 'ah-ui-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'panel' },
  template: `
    <h2>{{ title() }}</h2>
    <ng-content />
  `,
})
export class AhUiPanel {
  /** Header text rendered in the panel's `<h2>`. */
  readonly title = input.required<string>();
}
