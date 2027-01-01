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

  describe('background rescan', () => {
    const thumbnails = Array.from({ length: 6 }, (_, index) => `t${index}.jpg`);
    const ready = (id: string, overrides = {}) => makeVideo(id, { path: `D:\\Media\\${id}.mp4`, metadataVersion: 2, thumbnails, ...overrides });

    function setup(scanDirectory: () => Promise<unknown>) {
      const api = {
        cancelGeneration: vi.fn(), cancelDuplicateDetection: vi.fn(), resetLoadedDirectories: vi.fn(), loadCachedFolder: vi.fn(),
        scanDirectory: vi.fn(scanDirectory),
        saveCacheAtomic: vi.fn().mockResolvedValue(true),
        processMetadata: vi.fn().mockResolvedValue(true),
        generateThumbnails: vi.fn().mockResolvedValue(true),
      };
      Object.assign(window, { electronAPI: api });
      const controller = createSessionController({ onRequestQueueConfirm: vi.fn(), onClearQueueConfirm: vi.fn() });
      return { api, controller };
    }

    test('keeps the videos and running work while it adds new files and drops moved ones', async () => {
      const [kept, moved, added] = [ready('kept'), ready('moved'), ready('added', { thumbnails: [] })];
      let finish!: (value: unknown) => void;
      const { api, controller } = setup(() => new Promise((resolve) => { finish = resolve; }));
      useStore.setState({ directory: 'D:\\Media', directories: ['D:\\Media'] });
      useStore.getState().setVideos([kept, moved]);
      useStore.setState({ isGenerating: true });

      const rescan = controller.rescan('after-delete');
      expect(useStore.getState()).toMatchObject({ isScanning: false, isVerifying: true, isGenerating: true });
      expect(useStore.getState().videos).toHaveLength(2);

      await vi.waitFor(() => expect(api.scanDirectory).toHaveBeenCalledTimes(1));
      finish({ videos: [kept, added] });
      await vi.waitFor(() => expect(useStore.getState().videos.map((video) => video.id)).toEqual(['kept', 'added']));
      expect(useStore.getState().isGenerating).toBe(true);
      expect(api.generateThumbnails).not.toHaveBeenCalled();

      useStore.setState({ isGenerating: false });
      await rescan;
      expect(api.generateThumbnails).toHaveBeenCalledTimes(1);
      expect(api.cancelGeneration).not.toHaveBeenCalled();
      expect(api.cancelDuplicateDetection).not.toHaveBeenCalled();
      expect(api.resetLoadedDirectories).not.toHaveBeenCalled();
    });

    test('a video deleted during the check does not come back', async () => {
      const [kept, deleted] = [ready('kept'), ready('deleted')];
      let finish!: (value: unknown) => void;
      const { api, controller } = setup(() => new Promise((resolve) => { finish = resolve; }));
      useStore.setState({ directory: 'D:\\Media', directories: ['D:\\Media'] });
      useStore.getState().setVideos([kept, deleted]);

      const rescan = controller.rescan('manual');
      await vi.waitFor(() => expect(api.scanDirectory).toHaveBeenCalled());
      useStore.getState().removeDeletedVideos([deleted.path]);
      finish({ videos: [kept, deleted] });
      await rescan;
      expect(useStore.getState().videos.map((video) => video.id)).toEqual(['kept']);
    });

    // The ID covers path and size only, so a file rewritten at the same size keeps its ID and gets a new date.
    const group = (...videoIds: string[]) => ({
      id: videoIds.join('-'), videoIds, similarity: 100, suggestedKeeperId: videoIds[0], reason: '', matchType: 'exact' as const,
      pairs: videoIds.slice(1).map((bId) => ({ aId: videoIds[0], bId, similarity: 100, matchType: 'exact' as const })),
    });
    const clip = (aId: string, bId: string) => ({ aId, bId });

    test('a file rewritten at the same size leaves the results on screen, the others stay', async () => {
      const videos = ['a', 'b', 'c', 'changed'].map((id) => ready(id, { date: 1 }));
      const { controller } = setup(() => Promise.resolve({ videos: [...videos.slice(0, 3), { ...videos[3], date: 2 }] }));
      useStore.setState({ directory: 'D:\\Media', directories: ['D:\\Media'] });
      useStore.getState().setVideos(videos);
      useStore.setState({
        duplicateGroups: [group('a', 'b', 'changed')] as never,
        partialClips: [clip('a', 'c'), clip('c', 'changed')] as never,
      });

      await controller.rescan('manual');
      expect(useStore.getState().videos).toHaveLength(4);
      expect(useStore.getState().duplicateGroups.map((entry) => entry.videoIds)).toEqual([['a', 'b']]);
      expect(useStore.getState().partialClips).toEqual([clip('a', 'c')]);
    });

    test.each(['findDuplicates', 'findPartialClips'] as const)('%s leaves out a file that was rewritten while it ran', async (kind) => {
      const videos = ['a', 'b', 'changed'].map((id) => ready(id, { date: 1 }));
      const { api, controller } = setup(() => Promise.resolve({ videos: [videos[0], videos[1], { ...videos[2], date: 2 }] }));
      let finish!: (value: unknown) => void;
      Object.assign(api, { [kind]: vi.fn(() => new Promise((resolve) => { finish = resolve; })) });
      useStore.setState({ directory: 'D:\\Media', directories: ['D:\\Media'] });
      useStore.getState().setVideos(videos);

      const { settings } = useStore.getState();
      useStore.setState({ settings: { ...settings, duplicates: { ...settings.duplicates, partialClips: 'sound' } } });

      const run = controller[kind]();
      const rescan = controller.rescan('manual');
      await vi.waitFor(() => expect(useStore.getState().videosById.changed.date).toBe(2));
      finish({ status: 'ok', settingsKey: 'key', groups: [group('a', 'b', 'changed')], clips: [clip('a', 'b'), clip('a', 'changed')] });
      await Promise.all([run, rescan]);

      const state = useStore.getState();
      if (kind === 'findDuplicates') expect(state.duplicateGroups.map((entry) => entry.videoIds)).toEqual([['a', 'b']]);
      else expect(state.partialClips).toEqual([clip('a', 'b')]);
      expect(state.duplicateRun?.videos.map((video) => video.id)).toEqual(['a', 'b']);
    });

    test.each([
      [0, '1 duplicate groups detected.'],
      [1, '1 duplicate groups detected. 1 video could not be read and was skipped.'],
      [3, '1 duplicate groups detected. 3 videos could not be read and were skipped.'],
    ])('the duplicate result says that %i videos were skipped', async (skippedVideoCount, detail) => {
      const { api, controller } = setup(() => Promise.resolve({ videos: [] }));
      useStore.getState().setVideos([ready('a'), ready('b')]);
      Object.assign(api, {
        findDuplicates: vi.fn().mockResolvedValue({
          status: 'ok', settingsKey: 'key', groups: [group('a', 'b')],
          stats: { groupCount: 1, duplicateVideoCount: 2, exactGroupCount: 1, similarityGroupCount: 0, skippedVideoCount },
        }),
      });
      await controller.findDuplicates();
      expect(useStore.getState().toasts.find((toast) => toast.title === 'Duplicates found')?.detail).toBe(detail);
    });

    test('duplicate detection after a scan leaves out a file that was rewritten while it ran', async () => {
      const videos = ['a', 'b', 'changed'].map((id) => ready(id, { date: 1 }));
      const { api, controller } = setup(() => Promise.resolve({ videos }));
      let finish!: (value: unknown) => void;
      Object.assign(api, {
        loadCachedFolder: vi.fn().mockResolvedValue({ videos: [] }),
        findDuplicates: vi.fn(() => new Promise((resolve) => { finish = resolve; })),
      });
      const { settings } = useStore.getState();
      useStore.setState({
        directory: 'D:\\Media', directories: ['D:\\Media'],
        settings: { ...settings, duplicates: { ...settings.duplicates, enabled: true, runAfterScan: true } },
      });

      const scan = controller.scanDirectories(['D:\\Media']);
      await vi.waitFor(() => expect(useStore.getState().isFindingDuplicates).toBe(true));
      useStore.getState().setVideos([videos[0], videos[1], { ...videos[2], date: 2 }], { keepView: true, keepDuplicates: true });
      finish({ status: 'ok', settingsKey: 'key', groups: [group('a', 'b', 'changed')] });
      await scan;
      expect(useStore.getState().duplicateGroups.map((entry) => entry.videoIds)).toEqual([['a', 'b']]);
    });

    test('a failed check leaves running work and the videos alone', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { controller } = setup(() => Promise.reject(new Error('disk error')));
      useStore.setState({ directory: 'D:\\Media', directories: ['D:\\Media'] });
      useStore.getState().setVideos([ready('kept')]);
      useStore.setState({ isFindingDuplicates: true });
      await controller.rescan('manual');
      expect(useStore.getState()).toMatchObject({ isVerifying: false, isFindingDuplicates: true });
      expect(useStore.getState().videos).toHaveLength(1);
    });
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
