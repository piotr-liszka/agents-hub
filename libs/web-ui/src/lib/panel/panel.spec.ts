import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { AhUiPanel } from './panel';

describe('AhUiPanel', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AhUiPanel],
    }).compileComponents();
  });

  it('renders the required [title] input in the <h2>', () => {
    const fixture = TestBed.createComponent(AhUiPanel);
    fixture.componentRef.setInput('title', 'Agent backends');
    fixture.detectChanges();

    const h2 = fixture.nativeElement.querySelector('h2') as HTMLElement;
    expect(h2.textContent?.trim()).toBe('Agent backends');
  });

  it('applies the .panel host class', () => {
    const fixture = TestBed.createComponent(AhUiPanel);
    fixture.componentRef.setInput('title', 'Stats');
    fixture.detectChanges();

    expect((fixture.nativeElement as HTMLElement).classList.contains('panel')).toBe(true);
  });
});

@Component({
  imports: [AhUiPanel],
  template: `<ah-ui-panel title="Backends">
    <ul class="list">
      <li>item-one</li>
    </ul>
  </ah-ui-panel>`,
})
class HostWithBody {}

describe('AhUiPanel (content projection)', () => {
  it('projects body content alongside the title header', async () => {
    await TestBed.configureTestingModule({
      imports: [HostWithBody],
    }).compileComponents();

    const fixture = TestBed.createComponent(HostWithBody);
    fixture.detectChanges();

    const h2 = fixture.nativeElement.querySelector('h2') as HTMLElement;
    expect(h2.textContent?.trim()).toBe('Backends');

    const item = fixture.nativeElement.querySelector('ul.list li') as HTMLElement;
    expect(item.textContent?.trim()).toBe('item-one');
  });
});
