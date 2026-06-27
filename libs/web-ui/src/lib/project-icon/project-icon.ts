import { ChangeDetectionStrategy, Component, computed, input, linkedSignal } from '@angular/core';
import { AhUiIcon } from '../icon/icon';

/**
 * A project's icon: its real favicon (streamed from
 * `GET /api/projects/:id/favicon`) when the repo has one, else the generic
 * `package` icon. An `<img>` load error also falls back to the icon, so a repo
 * whose favicon disappears between list + fetch still renders.
 *
 * Usage: `<ah-ui-project-icon [projectId]="p.id" [hasFavicon]="p.hasFavicon" />`
 */
@Component({
  selector: 'ah-ui-project-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AhUiIcon],
  template: `
    @if (hasFavicon() && !failed()) {
      <img
        class="ah-proj-favicon"
        [src]="src()"
        [style.width.px]="size()"
        [style.height.px]="size()"
        alt=""
        (error)="failed.set(true)"
      />
    } @else {
      <ah-ui-icon name="package" [size]="size()" />
    }
  `,
  styles: [
    `
      .ah-proj-favicon {
        border-radius: 4px;
        object-fit: contain;
        flex: none;
        display: block;
      }
    `,
  ],
})
export class AhUiProjectIcon {
  readonly projectId = input('');
  readonly hasFavicon = input(false);
  readonly size = input(16);

  /** Resets to false whenever the project changes; set true on `<img>` error. */
  protected readonly failed = linkedSignal<string, boolean>({
    source: this.projectId,
    computation: () => false,
  });

  protected readonly src = computed(
    () => `/api/projects/${encodeURIComponent(this.projectId())}/favicon`,
  );
}
