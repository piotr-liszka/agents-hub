import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** Violet-leaning palette for deterministic seed → colour mapping. */
const COLORS = ['#9472ea', '#5a92ec', '#2bb277', '#e0a020', '#e2564a', '#b29bf3', '#6633cf'];

function hash(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

/**
 * A small circular avatar with initials over a deterministic, seed-derived
 * background colour. Stands in for the mockup's design-system Avatar.
 *
 * Usage: `<ah-ui-avatar seed="planner" initials="PL" [size]="26" />`
 */
@Component({
  selector: 'ah-ui-avatar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span
    class="ah-avatar"
    [style.width.px]="size()"
    [style.height.px]="size()"
    [style.background]="color()"
    [style.fontSize.px]="fontSize()"
    [attr.aria-label]="label()"
    [title]="label()"
    >{{ initials() }}</span
  >`,
  styles: [
    `
      .ah-avatar {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 999px;
        color: #fff;
        font-weight: 600;
        line-height: 1;
        letter-spacing: -0.01em;
        flex: none;
        user-select: none;
      }
    `,
  ],
})
export class AhUiAvatar {
  readonly seed = input('');
  readonly initials = input('');
  readonly size = input(26);
  /** Accessible label; defaults to the initials. */
  readonly ariaLabel = input<string>();

  protected readonly color = computed(() => COLORS[hash(this.seed()) % COLORS.length]);
  protected readonly fontSize = computed(() => Math.round(this.size() * 0.42));
  protected readonly label = computed(() => this.ariaLabel() ?? this.initials());
}
