import { describe, expectTypeOf, it } from 'vitest';
import type { ArtifactKind, MediaArtifactKind, RunMediaItem } from './run';

describe('run value-types', () => {
  it('ArtifactKind is the closed set of run outputs incl. review media', () => {
    expectTypeOf<ArtifactKind>().toEqualTypeOf<
      'diff' | 'commit' | 'log' | 'video' | 'screenshot'
    >();
  });

  it('MediaArtifactKind narrows ArtifactKind to the recorded-media kinds', () => {
    expectTypeOf<MediaArtifactKind>().toEqualTypeOf<'video' | 'screenshot'>();
  });

  it('RunMediaItem.kind is a media kind, not any artifact kind', () => {
    expectTypeOf<RunMediaItem['kind']>().toEqualTypeOf<MediaArtifactKind>();
  });
});
