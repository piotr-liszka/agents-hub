import { TestBed } from '@angular/core/testing';
import { axe } from 'jest-axe';
import { beforeEach, describe, expect, it } from 'vitest';
import { AhUiErrorState } from './error-state';

describe('AhUiErrorState', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AhUiErrorState],
    }).compileComponents();
  });

  it('renders the required [message] input', () => {
    const fixture = TestBed.createComponent(AhUiErrorState);
    fixture.componentRef.setInput('message', 'Failed to load runs.');
    fixture.detectChanges();

    const p = fixture.nativeElement.querySelector('p.pad.error-text') as HTMLElement;
    expect(p).not.toBeNull();
    expect(p.textContent?.trim()).toBe('Failed to load runs.');
  });

  it('marks the message as an assertive alert for screen readers', () => {
    const fixture = TestBed.createComponent(AhUiErrorState);
    fixture.componentRef.setInput('message', 'Boom');
    fixture.detectChanges();

    const p = fixture.nativeElement.querySelector('p') as HTMLElement;
    expect(p.getAttribute('role')).toBe('alert');
  });

  it('has no accessibility violations', async () => {
    const fixture = TestBed.createComponent(AhUiErrorState);
    fixture.componentRef.setInput('message', 'Something went wrong.');
    fixture.detectChanges();

    expect(await axe(fixture.nativeElement)).toHaveNoViolations();
  });
});
