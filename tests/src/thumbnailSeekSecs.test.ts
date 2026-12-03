import { describe, expect, it } from 'vitest';
import { thumbnailSeekSecs } from '../../src/utils';

const frames = (n: number, skip = 0) => Array.from({ length: n }, (_, i) => `C:/cache/thumbs/k/id/thumb_${String(i + skip + 1).padStart(2, '0')}.jpg`);

describe('thumbnailSeekSecs', () => {
  it('prefers the stored time', () => {
    expect(thumbnailSeekSecs({ thumbnails: frames(2), thumbSeekSecs: [7.5, null], durationSecs: 100 }, 0, 3, 6)).toBe(7.5);
  });

  it('estimates old frames the way they were spaced when made', () => {
    // 6 frames over 3s..97s: step 15.67, first at 3 + 7.83.
    const video = { thumbnails: frames(6), thumbSeekSecs: [null, null, null, null, null, null], durationSecs: 100 };
    expect(thumbnailSeekSecs(video, 0, 3, 6)).toBe(10.83);
    expect(thumbnailSeekSecs(video, 5, 3, 6)).toBe(89.17);
    expect(thumbnailSeekSecs({ thumbnails: frames(6), durationSecs: 100 }, 0, 3, 6)).toBe(10.83);
  });

  it('does not guess when it would be unreliable', () => {
    expect(thumbnailSeekSecs({ thumbnails: frames(1), durationSecs: 100 }, 0, 3, 6)).toBeUndefined();
    expect(thumbnailSeekSecs({ thumbnails: frames(6), durationSecs: null }, 0, 3, 6)).toBeUndefined();
    // A missing slot shifts every later frame, so slot numbers cannot be trusted.
    expect(thumbnailSeekSecs({ thumbnails: [...frames(2), ...frames(2, 3)], durationSecs: 100 }, 0, 3, 6)).toBeUndefined();
    // The last frames failed: 5 of the 6 that were asked for would be spaced wrongly.
    expect(thumbnailSeekSecs({ thumbnails: frames(5), durationSecs: 100 }, 4, 3, 6)).toBeUndefined();
    // Shorter than the intro skip: made as one midpoint frame.
    expect(thumbnailSeekSecs({ thumbnails: frames(6), durationSecs: 2 }, 0, 3, 6)).toBeUndefined();
  });
});
