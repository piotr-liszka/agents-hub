import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { statusBadgeClass } from '@agents-hub/web-shared';

/**
 * A run / workflow / step status pill. Wraps the global `.badge` class and
 * maps the status to a severity modifier via `statusBadgeClass`.
 *
 * The status text is rendered by default; pass projected content to append
 * extra detail (e.g. a count). An `aria-label` (defaulting to "Status: <s>")
 * gives a text alternative so colour is never the only signal.
 *
 * Usage:
 *   <ah-ui-status-badge [status]="r.status" />
 *   <ah-ui-status-badge [status]="st"><b>{{ count }}</b></ah-ui-status-badge>
 */
@Component({
  selector: 'ah-ui-status-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="badge {{ severity() }}" [attr.aria-label]="label()">
    <ng-content>{{ status() }}</ng-content>
  </span>`,
})
export class AhUiStatusBadge {
  /** Run / workflow / step status (e.g. 'running', 'succeeded'). */
  readonly status = input.required<string>();

  /** Override the accessible label. Defaults to "Status: <status>". */
  readonly ariaLabel = input<string>();

  protected readonly severity = computed(() => statusBadgeClass(this.status()));
  protected readonly label = computed(
    () => this.ariaLabel() ?? `Status: ${this.status()}`,
  );
}
