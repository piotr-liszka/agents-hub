import { TestBed } from '@angular/core/testing';
import { axe } from 'jest-axe';
import { beforeEach, describe, expect, it } from 'vitest';
import { AhUiStatusBadge } from './status-badge';

describe('AhUiStatusBadge', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AhUiStatusBadge],
    }).compileComponents();
  });

  it('renders the status text by default', () => {
    const fixture = TestBed.createComponent(AhUiStatusBadge);
    fixture.componentRef.setInput('status', 'running');
    fixture.detectChanges();

    const badge = fixture.nativeElement.querySelector('.badge') as HTMLElement;
    expect(badge.textContent?.trim()).toBe('running');
  });

  it('maps the status to its severity modifier class', () => {
    const fixture = TestBed.createComponent(AhUiStatusBadge);
    fixture.componentRef.setInput('status', 'running');
    fixture.detectChanges();

    const badge = fixture.nativeElement.querySelector('.badge') as HTMLElement;
    // 'running' -> 'accent' via statusBadgeClass.
    expect(badge.classList.contains('accent')).toBe(true);
  });

  it('falls back to the muted severity for unknown statuses', () => {
    const fixture = TestBed.createComponent(AhUiStatusBadge);
    fixture.componentRef.setInput('status', 'totally-unknown');
    fixture.detectChanges();

    const badge = fixture.nativeElement.querySelector('.badge') as HTMLElement;
    expect(badge.classList.contains('muted')).toBe(true);
  });

  it('exposes a default accessible label of "Status: <status>"', () => {
    const fixture = TestBed.createComponent(AhUiStatusBadge);
    fixture.componentRef.setInput('status', 'succeeded');
    fixture.detectChanges();

    const badge = fixture.nativeElement.querySelector('.badge') as HTMLElement;
    expect(badge.getAttribute('aria-label')).toBe('Status: succeeded');
  });

  it('honours an overridden ariaLabel input', () => {
    const fixture = TestBed.createComponent(AhUiStatusBadge);
    fixture.componentRef.setInput('status', 'failed');
    fixture.componentRef.setInput('ariaLabel', '3 of 5 steps failed');
    fixture.detectChanges();

    const badge = fixture.nativeElement.querySelector('.badge') as HTMLElement;
    expect(badge.getAttribute('aria-label')).toBe('3 of 5 steps failed');
  });

  it('has no accessibility violations', async () => {
    const fixture = TestBed.createComponent(AhUiStatusBadge);
    fixture.componentRef.setInput('status', 'running');
    fixture.detectChanges();

    expect(await axe(fixture.nativeElement)).toHaveNoViolations();
  });
});
