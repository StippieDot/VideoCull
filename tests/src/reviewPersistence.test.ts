// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  hasPendingReviewSaves,
  persistReviewState,
  resetAllRetryQueues,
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
});
