import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { AhUiProjectIcon } from './project-icon';

describe('AhUiProjectIcon', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [AhUiProjectIcon] }).compileComponents();
  });

  function render(projectId: string, hasFavicon: boolean) {
    const fixture = TestBed.createComponent(AhUiProjectIcon);
    fixture.componentRef.setInput('projectId', projectId);
    fixture.componentRef.setInput('hasFavicon', hasFavicon);
    fixture.detectChanges();
    return fixture;
  }

  it('renders the favicon img pointing at the project endpoint when hasFavicon', () => {
    const el = render('p1', true).nativeElement as HTMLElement;
    const img = el.querySelector('img.ah-proj-favicon') as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('/api/projects/p1/favicon');
    expect(el.querySelector('svg')).toBeNull();
  });

  it('renders the package icon fallback when no favicon', () => {
    const el = render('p1', false).nativeElement as HTMLElement;
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('svg')).not.toBeNull();
  });

  it('falls back to the package icon after an img load error', () => {
    const fixture = render('p1', true);
    const el = fixture.nativeElement as HTMLElement;
    el.querySelector('img')?.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('svg')).not.toBeNull();
  });
});
