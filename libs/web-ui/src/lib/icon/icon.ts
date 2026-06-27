import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/**
 * Inline Lucide-style SVG icons (1.75 stroke, round caps, 24 grid), ported
 * from the Orchestrator mockup. A handful of icons (`play`, `pause`, `zap`) are
 * filled rather than stroked.
 *
 * Usage: `<ah-ui-icon name="package" [size]="16" />`
 */
const PATHS: Record<string, string> = {
  'arrow-up': 'M12 19V5 M5 12l7-7 7 7',
  'arrow-left': 'M19 12H5 M12 19l-7-7 7-7',
  sparkles:
    'M12 3l1.6 4.4L18 9l-4.4 1.6L12 15l-1.6-4.4L6 9l4.4-1.6z M19 14l.7 1.9L21.5 17l-1.8.7L19 19.5l-.7-1.8L16.5 17l1.8-.6z',
  check: 'M20 6L9 17l-5-5',
  x: 'M18 6L6 18 M6 6l12 12',
  pause: 'M9 4H6v16h3z M18 4h-3v16h3z',
  play: 'M7 4.5v15l12-7.5z',
  lightbulb:
    'M9 18h6 M10 21h4 M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.3 1 2.5h6c0-1.2.3-1.8 1-2.5A6 6 0 0 0 12 3z',
  'git-branch':
    'M6 3v9 M18 9a3 3 0 1 0 0-.01z M6 21a3 3 0 1 0 0-.01z M6 3a3 3 0 1 0 0 .01z M18 9c0 5-6 4-6 9',
  'git-pull':
    'M6 3a3 3 0 1 0 0 .01z M6 21a3 3 0 1 0 0 .01z M6 6v9 M18 18a3 3 0 1 0 0 .01z M18 9v6 M14 6h3a1 1 0 0 1 1 1v2',
  rotate: 'M3 12a9 9 0 1 0 2.6-6.4L3 8 M3 3v5h5',
  zap: 'M13 2L4 14h7l-2 8 9-12h-7z',
  flask: 'M9 3h6 M10 3v6L5 18a1.5 1.5 0 0 0 1.3 2.3h11.4A1.5 1.5 0 0 0 19 18l-5-9V3',
  video:
    'M3 6.5A1.5 1.5 0 0 1 4.5 5h9A1.5 1.5 0 0 1 15 6.5v11A1.5 1.5 0 0 1 13.5 19h-9A1.5 1.5 0 0 1 3 17.5z M15 10l6-3.5v11L15 14',
  more: 'M12 6h.01 M12 12h.01 M12 18h.01',
  'chevron-down': 'M6 9l6 6 6-6',
  plus: 'M12 5v14 M5 12h14',
  package: 'M3 7.5l9-4.5 9 4.5v9l-9 4.5-9-4.5z M3 7.5l9 4.5 9-4.5 M12 12v9',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M20 20l-3.6-3.6',
  cpu: 'M9 2v3 M15 2v3 M9 19v3 M15 19v3 M2 9h3 M2 15h3 M19 9h3 M19 15h3 M6 6h12v12H6z M10 10h4v4h-4z',
  file: 'M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7z M14 3v4h4',
  wrench:
    'M14.5 6a3.5 3.5 0 0 0-4.6 4.3L3 17.2 5.8 20l6.9-6.9A3.5 3.5 0 0 0 17 8.5l-2.2 2.2-1.5-1.5L15.5 7',
  terminal:
    'M5 5h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z M8 9l3 3-3 3 M13 15h4',
  sliders: 'M4 6h7 M15 6h5 M4 12h11 M19 12h1 M4 18h2 M10 18h10 M13 4v4 M17 10v4 M8 16v4',
  'corner-down': 'M4 5v6a2 2 0 0 0 2 2h12 M14 9l4 4-4 4',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  trash:
    'M4 7h16 M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2 M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13',
  home: 'M4 11l8-7 8 7 M6 10v9a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-9',
};

/** Icons that render filled rather than stroked. */
const FILLED = new Set(['play', 'pause', 'zap']);

@Component({
  selector: 'ah-ui-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<svg
    [attr.width]="size()"
    [attr.height]="size()"
    viewBox="0 0 24 24"
    [attr.fill]="filled() ? 'currentColor' : 'none'"
    [attr.stroke]="filled() ? 'none' : 'currentColor'"
    [attr.stroke-width]="stroke()"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
    style="display:block"
  >
    @for (d of segments(); track $index) {
      <path [attr.d]="d"></path>
    }
  </svg>`,
})
export class AhUiIcon {
  /** Icon name (see the path table). Unknown names render nothing. */
  readonly name = input.required<string>();
  readonly size = input(18);
  readonly stroke = input(1.75);

  protected readonly filled = computed(() => FILLED.has(this.name()));
  /** Split the multi-subpath `d` string into individual `<path>` segments. */
  protected readonly segments = computed(() => {
    const d = PATHS[this.name()];
    if (!d) {
      return [] as string[];
    }
    return d.split(' M').map((seg, i) => (i ? 'M' + seg : seg));
  });
}
