import { TestBed } from '@angular/core/testing';
import { axe } from 'jest-axe';
import { beforeEach, describe, expect, it } from 'vitest';
import { AhUiIcon } from './icon';

describe('AhUiIcon', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [AhUiIcon] }).compileComponents();
  });

  function render(name: string, size?: number) {
    const fixture = TestBed.createComponent(AhUiIcon);
    fixture.componentRef.setInput('name', name);
    if (size !== undefined) {
      fixture.componentRef.setInput('size', size);
    }
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('renders an svg sized by the size input', () => {
    const svg = render('package', 16).querySelector('svg') as SVGElement;
    expect(svg.getAttribute('width')).toBe('16');
    expect(svg.getAttribute('height')).toBe('16');
  });

  it('splits a multi-subpath icon into multiple <path> segments', () => {
    // 'package' has three M-subpaths.
    expect(render('package').querySelectorAll('path').length).toBe(3);
  });

  it('renders filled icons with fill and no stroke', () => {
    const svg = render('play').querySelector('svg') as SVGElement;
    expect(svg.getAttribute('fill')).toBe('currentColor');
    expect(svg.getAttribute('stroke')).toBe('none');
  });

  it('renders stroked icons with stroke and no fill', () => {
    const svg = render('check').querySelector('svg') as SVGElement;
    expect(svg.getAttribute('stroke')).toBe('currentColor');
    expect(svg.getAttribute('fill')).toBe('none');
  });

  it('renders nothing for an unknown icon name', () => {
    expect(render('does-not-exist').querySelectorAll('path').length).toBe(0);
  });

  it('hides the decorative svg from assistive tech', () => {
    const svg = render('check').querySelector('svg') as SVGElement;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
  });

  it('has no accessibility violations', async () => {
    expect(await axe(render('check'))).toHaveNoViolations();
  });
});
