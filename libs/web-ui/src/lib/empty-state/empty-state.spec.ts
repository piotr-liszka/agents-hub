import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { axe } from 'jest-axe';
import { beforeEach, describe, expect, it } from 'vitest';
import { AhUiEmptyState } from './empty-state';

describe('AhUiEmptyState', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AhUiEmptyState],
    }).compileComponents();
  });

  it('renders the [message] input when no content is projected', () => {
    const fixture = TestBed.createComponent(AhUiEmptyState);
    fixture.componentRef.setInput('message', 'No runs match these filters.');
    fixture.detectChanges();

    const p = fixture.nativeElement.querySelector('p.pad.hint') as HTMLElement;
    expect(p).not.toBeNull();
    expect(p.textContent?.trim()).toBe('No runs match these filters.');
  });

  it('renders an empty hint by default', () => {
    const fixture = TestBed.createComponent(AhUiEmptyState);
    fixture.detectChanges();

    const p = fixture.nativeElement.querySelector('p.pad.hint') as HTMLElement;
    expect(p.textContent?.trim()).toBe('');
  });

  it('has no accessibility violations', async () => {
    const fixture = TestBed.createComponent(AhUiEmptyState);
    fixture.componentRef.setInput('message', 'No backends configured.');
    fixture.detectChanges();

    expect(await axe(fixture.nativeElement)).toHaveNoViolations();
  });
});

@Component({
  imports: [AhUiEmptyState],
  template: `<ah-ui-empty-state>Projected fallback content</ah-ui-empty-state>`,
})
class HostWithProjection {}

describe('AhUiEmptyState (content projection)', () => {
  it('renders projected content over the default message', async () => {
    await TestBed.configureTestingModule({
      imports: [HostWithProjection],
    }).compileComponents();

    const fixture = TestBed.createComponent(HostWithProjection);
    fixture.detectChanges();

    const p = fixture.nativeElement.querySelector('p.pad.hint') as HTMLElement;
    expect(p.textContent?.trim()).toBe('Projected fallback content');
  });
});
