import { describe, expect, test } from 'vitest';
import { __test__ } from '../../../src/components/ReviewMode';
import { makeVideo } from '../../helpers/videoFactory';

describe('ReviewMode helpers', () => {
  test('builds review-scope progress and summary data in one pass', () => {
    const alpha = makeVideo('alpha', { status: 'pending' });
    const beta = makeVideo('beta', { status: 'keep' });
    const gamma = makeVideo('gamma', { status: 'delete', sizeBytes: 300 });
    const delta = makeVideo('delta', { status: 'skipped' });
    const videosById = new Map([
      [alpha.id, alpha],
      [beta.id, beta],
      [gamma.id, gamma],
      [delta.id, delta],
    ]);

    const result = __test__.buildReviewScope(videosById, ['alpha', 'missing', 'beta', 'gamma', 'delta']);

    expect(result.reviewVideos.map((video) => video.id)).toEqual(['alpha', 'beta', 'gamma', 'delta']);
    expect(result.pendingIndexes).toEqual([0]);
    expect(result.decidedCount).toBe(3);
    expect(result.remainingCount).toBe(1);
    expect(result.progressPct).toBe(75);
    expect(result.summary).toEqual({
      keep: 1,
      delete: 1,
      skipped: 1,
      pending: 1,
      deleteSize: 300,
    });
  });

  test('sizes review media by both viewport width and available height', () => {
    const defaultWindow = __test__.getReviewMediaWidth(1984, 1275, true);
    const maximized4k = __test__.getReviewMediaWidth(4096, 2160, true);
    const scaled4kWindow = __test__.getReviewMediaWidth(2048, 1117, true);
    const shortWindow = __test__.getReviewMediaWidth(1366, 768, true);

    expect(defaultWindow).toBeLessThan(1984 - 280);
    expect(maximized4k).toBe(1950);
    expect(scaled4kWindow).toBeLessThan(1950);
    expect(maximized4k).toBeGreaterThan(defaultWindow);
    expect(shortWindow).toBeLessThan(defaultWindow);
  });

  test('converts wheel deltas to seek seconds with dominant-axis selection, deltaMode normalization, and sensitivity', () => {
    // 24 notches * 100px = 2400px -> 60s at 1x sensitivity
    expect(__test__.wheelDeltaToSeekSeconds({ deltaX: 0, deltaY: 2400, deltaMode: 0 }, 1)).toBe(60);
    // Sensitivity scales proportionally
    expect(__test__.wheelDeltaToSeekSeconds({ deltaX: 0, deltaY: 100, deltaMode: 0 }, 2)).toBe(5);
    // Dominant axis wins on diagonal trackpad gestures
    expect(__test__.wheelDeltaToSeekSeconds({ deltaX: -120, deltaY: 40, deltaMode: 0 }, 1)).toBe(3);
    expect(__test__.wheelDeltaToSeekSeconds({ deltaX: 40, deltaY: 120, deltaMode: 0 }, 1)).toBe(3);
    // Line and page modes normalize before scaling
    expect(__test__.wheelDeltaToSeekSeconds({ deltaX: 0, deltaY: 3, deltaMode: 1 }, 1)).toBeCloseTo(2.5);
    expect(__test__.wheelDeltaToSeekSeconds({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 1)).toBe(7.5);
    // Zero or non-finite deltas produce 0
    expect(__test__.wheelDeltaToSeekSeconds({ deltaX: 0, deltaY: 0, deltaMode: 0 }, 1)).toBe(0);
    expect(__test__.wheelDeltaToSeekSeconds({ deltaX: Number.NaN, deltaY: 0, deltaMode: 0 }, 1)).toBe(0);
    // Modifier scaling: Alt = 4x faster, Shift = 0.1x finer (including Shift-converted horizontal deltaX)
    expect(__test__.wheelDeltaToSeekSeconds({ deltaX: 0, deltaY: 100, deltaMode: 0, altKey: true }, 1)).toBe(10);
    expect(__test__.wheelDeltaToSeekSeconds({ deltaX: 0, deltaY: 100, deltaMode: 0, shiftKey: true }, 1)).toBeCloseTo(0.25);
    expect(__test__.wheelDeltaToSeekSeconds({ deltaX: 100, deltaY: 0, deltaMode: 0, shiftKey: true }, 1)).toBeCloseTo(0.25);
    // Modifier scaling compounds with sensitivity; holding both cancels out to 1x
    expect(__test__.wheelDeltaToSeekSeconds({ deltaX: 0, deltaY: 100, deltaMode: 0, altKey: true }, 2)).toBe(20);
    expect(__test__.wheelDeltaToSeekSeconds({ deltaX: 0, deltaY: 100, deltaMode: 0, shiftKey: true }, 2)).toBeCloseTo(0.5);
    expect(__test__.wheelDeltaToSeekSeconds({ deltaX: 0, deltaY: 100, deltaMode: 0, altKey: true, shiftKey: true }, 1)).toBe(2.5);
  });

  test('swiping right moves forward, and reversing only swaps vertical scrolling', () => {
    const swipeRight = { deltaX: -100, deltaY: 0, deltaMode: 0 };
    const scrollDown = { deltaX: 0, deltaY: 100, deltaMode: 0 };
    expect(__test__.wheelDeltaToSeekSeconds(swipeRight, 1)).toBe(2.5);
    expect(__test__.wheelDeltaToSeekSeconds(swipeRight, 1, true)).toBe(2.5);
    expect(__test__.wheelDeltaToSeekSeconds(scrollDown, 1, true)).toBe(-2.5);
    // Shift turns a plain wheel into deltaX, so it follows the vertical direction
    expect(__test__.wheelDeltaToSeekSeconds({ deltaX: 100, deltaY: 0, deltaMode: 0, shiftKey: true }, 1, true)).toBeCloseTo(-0.25);
  });

  test('wraps seek times past either end while looping', () => {
    expect(__test__.wrapSeekTime(125, 120)).toBe(5);
    expect(__test__.wrapSeekTime(-5, 120)).toBe(115);
    expect(__test__.wrapSeekTime(-245, 120)).toBe(115);
    expect(__test__.wrapSeekTime(60, 120)).toBe(60);
    expect(__test__.wrapSeekTime(5, Number.NaN)).toBe(0);
  });

  test('clamps wheel seek target times to valid duration bounds', () => {
    expect(__test__.clampSeekTime(-5, 120)).toBe(0);
    expect(__test__.clampSeekTime(45, 120)).toBe(45);
    expect(__test__.clampSeekTime(150, 120)).toBe(120);
    expect(__test__.clampSeekTime(10, Number.NaN)).toBe(0);
    expect(__test__.clampSeekTime(10, 0)).toBe(0);
  });
});
