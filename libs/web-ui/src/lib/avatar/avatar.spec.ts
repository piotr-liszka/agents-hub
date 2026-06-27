import { TestBed } from '@angular/core/testing';
import { axe } from 'jest-axe';
import { beforeEach, describe, expect, it } from 'vitest';
import { AhUiAvatar } from './avatar';

describe('AhUiAvatar', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [AhUiAvatar] }).compileComponents();
  });

  function render(seed: string, initials: string) {
    const fixture = TestBed.createComponent(AhUiAvatar);
    fixture.componentRef.setInput('seed', seed);
    fixture.componentRef.setInput('initials', initials);
    fixture.detectChanges();
    return fixture.nativeElement.querySelector('.ah-avatar') as HTMLElement;
  }

  it('renders the initials', () => {
    expect(render('planner', 'PL').textContent?.trim()).toBe('PL');
  });

  it('derives a stable background colour from the seed', () => {
    const a = render('planner', 'PL').style.background;
    const b = render('planner', 'PL').style.background;
    expect(a).toBe(b);
    expect(a).not.toBe('');
  });

  it('defaults the accessible label to the initials', () => {
    expect(render('builder', 'BD').getAttribute('aria-label')).toBe('BD');
  });

  it('has no accessibility violations', async () => {
    expect(await axe(render('reviewer', 'RV'))).toHaveNoViolations();
  });
});
