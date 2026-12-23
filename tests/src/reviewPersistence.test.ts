// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  hasPendingReviewSaves,
  persistReviewState,
  remapVideoIds,
  resetAllRetryQueues,
  settleReviewSaves,
  setReviewPersistenceNotifier,
} from '../../src/reviewPersistence';
import { makeVideo } from '../helpers/videoFactory';

describe('reviewPersistence', () => {
  beforeEach(async () => {
    await resetAllRetryQueues();
    setReviewPersistenceNotifier(() => {});
  });

  afterEach(async () => {
    vi.useRealTimers();
    await resetAllRetryQueues();
    vi.restoreAllMocks();
  });

  test('tracks in-flight requests in hasPendingReviewSaves and flushes retries on reset', async () => {
    let resolveSave!: (ok: boolean) => void;
    const saveReviewState = vi.fn()
      .mockImplementationOnce(() => new Promise<boolean>((resolve) => {
        resolveSave = resolve;
      }))
      .mockResolvedValue(true);

    Object.assign(window, { electronAPI: { saveReviewState } });

    const video = makeVideo('a', { path: 'D:\\Media\\a.mp4', status: 'keep' });
    persistReviewState('D:\\Media', ['D:\\Media'], [video], ['status']);

    expect(hasPendingReviewSaves()).toBe(true);
    expect(saveReviewState).toHaveBeenCalledTimes(1);

    // Simulate failed first write so a retry gets queued.
    resolveSave(false);
    await Promise.resolve();
    await Promise.resolve();

    expect(hasPendingReviewSaves()).toBe(true);
    await resetAllRetryQueues();
    expect(saveReviewState).toHaveBeenCalledTimes(2);
    expect(hasPendingReviewSaves()).toBe(false);
  });

  test('does not let an older failed save overwrite a newer acknowledged token', async () => {
    vi.useFakeTimers();
    let resolveFirst!: (ok: boolean) => void;
    const saveReviewState = vi.fn()
      .mockImplementationOnce(() => new Promise<boolean>((resolve) => {
        resolveFirst = resolve;
      }))
      .mockResolvedValue(true);

    Object.assign(window, { electronAPI: { saveReviewState } });

    const firstVersion = makeVideo('a', { path: 'D:\\Media\\a.mp4', status: 'keep' });
    const newerVersion = makeVideo('a', { path: 'D:\\Media\\a.mp4', status: 'delete' });

    persistReviewState('D:\\Media', ['D:\\Media'], [firstVersion], ['status']);
    persistReviewState('D:\\Media', ['D:\\Media'], [newerVersion], ['status']);

    // Resolve first call as failed, then second call succeeds with status='delete'.
    resolveFirst(false);
    await vi.runAllTimersAsync();
    await resetAllRetryQueues();

    const lastCallUpdates = saveReviewState.mock.calls[saveReviewState.mock.calls.length - 1]?.[1];
    // Even if a retry ran, it must never regress status back to 'keep'.
    if (lastCallUpdates) {
      expect(lastCallUpdates[0]?.changes?.status).not.toBe('keep');
    }
    expect(hasPendingReviewSaves()).toBe(false);
  });

  test('settleReviewSaves waits for a retry of the given videos and reports success', async () => {
    const saveReviewState = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    Object.assign(window, { electronAPI: { saveReviewState } });

    persistReviewState('D:\\Media', ['D:\\Media'], [makeVideo('a', { path: 'D:\\Media\\a.mp4', status: 'keep' })], ['status']);

    await expect(settleReviewSaves(['a'])).resolves.toEqual({ ok: true });
    expect(saveReviewState).toHaveBeenCalledTimes(2);
    expect(hasPendingReviewSaves()).toBe(false);
  });

  test('settleReviewSaves reports a change whose retries ran out, even though nothing is queued any more', async () => {
    const saveReviewState = vi.fn().mockResolvedValue(false);
    Object.assign(window, { electronAPI: { saveReviewState } });

    persistReviewState('D:\\Media', ['D:\\Media'], [makeVideo('a', { path: 'D:\\Media\\a.mp4', status: 'keep' })], ['status']);

    await expect(settleReviewSaves(['a'])).resolves.toEqual({ ok: false });
    expect(hasPendingReviewSaves()).toBe(false);
    // Another video is unaffected, and a later successful save clears the failure.
    await expect(settleReviewSaves(['b'])).resolves.toEqual({ ok: true });
    saveReviewState.mockResolvedValue(true);
    persistReviewState('D:\\Media', ['D:\\Media'], [makeVideo('a', { path: 'D:\\Media\\a.mp4', status: 'delete' })], ['status']);
    await expect(settleReviewSaves(['a'])).resolves.toEqual({ ok: true });
  });

  test('remapVideoIds sends a queued retry to the new identity', async () => {
    vi.useFakeTimers();
    const saveReviewState = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    Object.assign(window, { electronAPI: { saveReviewState } });

    persistReviewState('D:\\Media', ['D:\\Media'], [makeVideo('a', { path: 'D:\\Media\\a.mp4', rating: 4 })], ['rating']);
    await vi.advanceTimersByTimeAsync(0);
    remapVideoIds(new Map([['a', { id: 'b', path: 'D:\\Media\\b.mp4' }]]));
    await vi.runAllTimersAsync();

    expect(saveReviewState).toHaveBeenLastCalledWith('D:\\Media', [{ id: 'b', path: 'D:\\Media\\b.mp4', changes: { rating: 4 } }]);
  });
});
