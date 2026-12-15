// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createSessionController } from '../../src/sessionController';
import useStore from '../../src/store';
import { makeVideo } from '../helpers/videoFactory';

function getStoreApi() {
  return useStore as typeof useStore & {
    getInitialState: () => ReturnType<typeof useStore.getState>;
  };
}

describe('sessionController regression tests', () => {
  beforeEach(() => {
    const store = getStoreApi();
    store.setState(store.getInitialState(), true);
  });

  afterEach(() => {
    delete (window as { electronAPI?: unknown }).electronAPI;
    vi.restoreAllMocks();
  });

  test('superseded scan stops starting stale thumbnail jobs and does not leave isGenerating stuck true', async () => {
    let resolveFirstMetadata!: () => void;
    const processMetadata = vi.fn()
      .mockImplementationOnce(() => new Promise<void>((resolve) => { resolveFirstMetadata = resolve; }))
      .mockResolvedValue(undefined);
    const generateThumbnails = vi.fn().mockResolvedValue(true);

    const v1 = makeVideo('v1', { path: 'D:\\First\\a.mp4', metadataVersion: 1, thumbnails: [] });
    const v2 = makeVideo('v2', { path: 'D:\\Second\\b.mp4', metadataVersion: 2, thumbnails: ['t1.jpg', 't2.jpg', 't3.jpg', 't4.jpg', 't5.jpg', 't6.jpg'] });

    Object.assign(window, {
      electronAPI: {
        cancelGeneration: vi.fn().mockResolvedValue(undefined),
        cancelDuplicateDetection: vi.fn().mockResolvedValue(undefined),
        resetLoadedDirectories: vi.fn().mockResolvedValue(undefined),
        loadCachedFolder: vi.fn().mockResolvedValue({ videos: [] }),
        scanDirectory: vi.fn()
          .mockResolvedValueOnce({ videos: [v1] })
          .mockResolvedValueOnce({ videos: [v2] }),
        saveCacheAtomic: vi.fn().mockResolvedValue(true),
        processMetadata,
        generateThumbnails,
      },
    });

    const controller = createSessionController({
      onRequestQueueConfirm: vi.fn(),
      onClearQueueConfirm: vi.fn(),
    });

    const firstScan = controller.scanDirectories(['D:\\First']);
    await vi.waitFor(() => expect(processMetadata).toHaveBeenCalledTimes(1));

    await controller.scanDirectories(['D:\\Second']);
    expect(useStore.getState().isGenerating).toBe(false);

    resolveFirstMetadata();
    await firstScan;

    expect(generateThumbnails).not.toHaveBeenCalled();
    expect(useStore.getState().isGenerating).toBe(false);
  });

  test('continues regenerating remaining folders when one folder fails', async () => {
    const a = makeVideo('a', { path: 'D:\\RootA\\a.mp4', thumbnails: [] });
    const b = makeVideo('b', { path: 'D:\\RootB\\b.mp4', thumbnails: [] });
    useStore.setState({
      directory: 'D:\\RootA',
      directories: ['D:\\RootA', 'D:\\RootB'],
    });
    useStore.getState().setVideos([a, b]);

    const generateThumbnails = vi.fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    Object.assign(window, {
      electronAPI: { generateThumbnails },
    });

    const controller = createSessionController({
      onRequestQueueConfirm: vi.fn(),
      onClearQueueConfirm: vi.fn(),
    });

    await controller.regenerateThumbnails([a, b]);

    expect(generateThumbnails).toHaveBeenCalledTimes(2);
    expect(generateThumbnails).toHaveBeenNthCalledWith(1, [a], 'D:\\RootA', { force: true });
    expect(generateThumbnails).toHaveBeenNthCalledWith(2, [b], 'D:\\RootB', { force: true });
    const failToast = useStore.getState().toasts.find((t) => t.title === 'Regeneration failed' && t.kind === 'error');
    expect(failToast?.detail).toContain('1 selected video was not processed');
    expect(useStore.getState().isGenerating).toBe(false);
  });

  test('after-scan duplicate run honors filtered scope and reports errors', async () => {
    const keepA = makeVideo('a', { path: 'D:\\Media\\a.mp4', status: 'keep', metadataVersion: 2, thumbnails: ['1', '2', '3', '4', '5', '6'] });
    const keepB = makeVideo('b', { path: 'D:\\Media\\b.mp4', status: 'keep', metadataVersion: 2, thumbnails: ['1', '2', '3', '4', '5', '6'] });
    const delC = makeVideo('c', { path: 'D:\\Media\\c.mp4', status: 'delete', metadataVersion: 2, thumbnails: ['1', '2', '3', '4', '5', '6'] });

    useStore.getState().updateSettings({
      duplicates: {
        ...useStore.getState().settings.duplicates,
        enabled: true,
        runAfterScan: true,
        defaultScope: 'filtered',
      },
    });
    useStore.getState().setStatusFilter('keep');

    const findDuplicates = vi.fn().mockResolvedValue({ status: 'error', error: 'Worker crashed' });
    Object.assign(window, {
      electronAPI: {
        cancelGeneration: vi.fn().mockResolvedValue(undefined),
        cancelDuplicateDetection: vi.fn().mockResolvedValue(undefined),
        resetLoadedDirectories: vi.fn().mockResolvedValue(undefined),
        loadCachedFolder: vi.fn().mockResolvedValue({ videos: [] }),
        scanDirectory: vi.fn().mockResolvedValue({ videos: [keepA, keepB, delC] }),
        saveCacheAtomic: vi.fn().mockResolvedValue(true),
        processMetadata: vi.fn().mockResolvedValue(undefined),
        generateThumbnails: vi.fn().mockResolvedValue(true),
        findDuplicates,
      },
    });

    const controller = createSessionController({
      onRequestQueueConfirm: vi.fn(),
      onClearQueueConfirm: vi.fn(),
    });

    await controller.scanDirectories(['D:\\Media']);

    expect(findDuplicates).toHaveBeenCalledTimes(1);
    const [passedVideos] = findDuplicates.mock.calls[0]!;
    expect(passedVideos.map((v: { id: string }) => v.id)).toEqual(['a', 'b']);
    expect(useStore.getState().toasts.some((t) => t.title === 'Duplicate detection failed' && t.detail === 'Worker crashed')).toBe(true);
    expect(useStore.getState().isFindingDuplicates).toBe(false);
  });
});
