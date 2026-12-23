import useStore, { flushPendingReviewSaves, persistSettings, runWithUndoAction } from '../../src/store';
import { folderKey } from '../../src/sessions';
import type { VideoStore } from '../../src/types';
import { makeDuplicateGroup as makeGroup, makeVideo } from '../helpers/videoFactory';

type ElectronApiMock = {
  saveConfig: ReturnType<typeof vi.fn>;
  saveCache: ReturnType<typeof vi.fn>;
  saveCacheAtomic: ReturnType<typeof vi.fn>;
  saveReviewState: ReturnType<typeof vi.fn>;
  getConfig: ReturnType<typeof vi.fn>;
  validateDroppedPath: ReturnType<typeof vi.fn>;
  cancelFinishAction: ReturnType<typeof vi.fn>;
};

function getStoreApi() {
  return useStore as typeof useStore & {
    getInitialState: () => VideoStore;
  };
}

function installElectronApiMock(): ElectronApiMock {
  const electronAPI = {
    saveConfig: vi.fn().mockResolvedValue(true),
    saveCache: vi.fn().mockResolvedValue(true),
    saveCacheAtomic: vi.fn().mockResolvedValue(true),
    saveReviewState: vi.fn().mockResolvedValue(true),
    getConfig: vi.fn().mockResolvedValue(null),
    validateDroppedPath: vi.fn(),
    cancelFinishAction: vi.fn().mockResolvedValue(undefined),
  };
  (globalThis as { window?: unknown }).window = { electronAPI };
  return electronAPI;
}

function flushMicrotasks() {
  return Promise.resolve();
}

describe('useStore public behavior', () => {
  let electronAPI: ElectronApiMock;

  beforeEach(() => {
    electronAPI = installElectronApiMock();
    const store = getStoreApi();
    store.setState(store.getInitialState(), true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('starting a new session root updates recent sessions and clears duplicate/review state', async () => {
    const store = getStoreApi();
    store.setState({
      duplicateGroupsMode: true,
      duplicateGroups: [makeGroup()],
      duplicateFilter: true,
      reviewIndex: 5,
      reviewMode: true,
      reviewScopeIds: ['old'],
      activeReviewVideoPath: 'D:\\Old\\old.mp4',
    });

    useStore.getState().setDirectory('D:\\Media');
    await flushMicrotasks();

    const state = useStore.getState();
    expect(state.directory).toBe('D:\\Media');
    expect(state.directories).toEqual(['D:\\Media']);
    expect(state.reviewMode).toBe(false);
    expect(state.reviewIndex).toBe(0);
    expect(state.reviewScopeIds).toBeNull();
    expect(state.activeReviewVideoPath).toBeNull();
    expect(state.duplicateGroupsMode).toBe(false);
    expect(state.duplicateGroups).toEqual([]);
    expect(state.duplicateFilter).toBe(false);
    expect(state.settings.recentSessions[0]).toMatchObject({ folders: ['D:\\Media'], includeSubfolders: true });
    expect(state.settings.lastSession).toEqual({ folders: ['D:\\Media'], includeSubfolders: true });
    expect(electronAPI.saveConfig).toHaveBeenCalledTimes(1);
  });

  test('adding another session root deduplicates directory identities and preserves the active root order', async () => {
    useStore.getState().setDirectory('D:\\Media');
    useStore.getState().addDirectory('d:/media/');
    useStore.getState().addDirectory('E:\\Clips');
    await flushMicrotasks();

    const state = useStore.getState();
    expect(state.directory).toBe('D:\\Media');
    expect(state.directories).toEqual(['D:\\Media', 'E:\\Clips']);
    // Adding folders grows the open session's recent entry instead of listing each folder.
    expect(state.settings.recentSessions.map((recent) => recent.folders)).toEqual([['D:\\Media', 'E:\\Clips']]);
    expect(state.settings.lastSession?.folders).toEqual(['D:\\Media', 'E:\\Clips']);
  });

  test('adding nested session roots keeps only the broadest scan root', async () => {
    useStore.getState().setDirectory('D:\\Media');
    useStore.getState().addDirectory('D:\\Media\\Trips');
    useStore.getState().addDirectory('E:\\Clips\\Summer');
    useStore.getState().addDirectory('E:\\Clips');
    await flushMicrotasks();

    const state = useStore.getState();
    expect(state.directories).toEqual(['D:\\Media', 'E:\\Clips']);
  });

  test('a successful probe clears a remembered metadata failure', () => {
    useStore.getState().setVideos([makeVideo('a', { metadataFailedAt: 1, metadataFailureReason: 'Invalid media data' })]);

    useStore.getState().updateVideoThumbnailsBatch([{ videoId: 'a', metadataFailedAt: null, metadataFailureReason: null }]);

    expect(useStore.getState().videos[0]).toMatchObject({ metadataFailedAt: null, metadataFailureReason: null });
  });

  test('a media update without failure fields keeps a remembered metadata failure', () => {
    useStore.getState().setVideos([makeVideo('a', { metadataFailedAt: 1, metadataFailureReason: 'Invalid media data' })]);

    useStore.getState().updateVideoThumbnailsBatch([{ videoId: 'a', durationSecs: 5 }]);

    expect(useStore.getState().videos[0]).toMatchObject({ metadataFailedAt: 1, metadataFailureReason: 'Invalid media data' });
  });

  test('searches video filenames and paths case-insensitively', () => {
    useStore.getState().setVideos([
      makeVideo('trip', { filename: 'Summer Trip.mp4', path: 'D:\\Media\\Spain\\Summer Trip.mp4' }),
      makeVideo('meeting', { filename: 'Meeting.mp4', path: 'D:\\Media\\Work\\Meeting.mp4' }),
    ]);

    useStore.getState().setSearchQuery('  SPAIN  ');

    expect(useStore.getState().searchQuery).toBe('  SPAIN  ');
    expect(useStore.getState().filteredVideos.map((video) => video.id)).toEqual(['trip']);
  });

  test('combines grid search with existing filters', () => {
    useStore.getState().setVideos([
      makeVideo('pending-trip', { filename: 'Trip pending.mp4', status: 'pending' }),
      makeVideo('kept-trip', { filename: 'Trip kept.mp4', status: 'keep' }),
    ]);

    useStore.getState().setSearchQuery('trip');
    useStore.getState().setStatusFilter('keep');

    expect(useStore.getState().filteredVideos.map((video) => video.id)).toEqual(['kept-trip']);
  });

  test('search prunes grid selections that are no longer visible', () => {
    useStore.getState().setVideos([
      makeVideo('trip', { filename: 'Trip.mp4' }),
      makeVideo('meeting', { filename: 'Meeting.mp4' }),
    ]);
    useStore.getState().setGridSelectionIds(new Set(['trip', 'meeting']));
    useStore.getState().setGridSelectionAnchorId('meeting');

    useStore.getState().setSearchQuery('trip');

    expect(Array.from(useStore.getState().gridSelectionIds)).toEqual(['trip']);
    expect(useStore.getState().gridSelectionAnchorId).toBeNull();
  });

  test('opening another folder or closing the session disarms a chosen sleep or shutdown', () => {
    useStore.getState().setDirectory('D:\Other');
    useStore.getState().setDirectory(null);

    expect(electronAPI.cancelFinishAction).toHaveBeenCalledTimes(2);
  });

  test('starting a replacement folder session clears grid search', () => {
    useStore.getState().setSearchQuery('trip');

    useStore.getState().setDirectory('D:\\Other');

    expect(useStore.getState().searchQuery).toBe('');
  });

  test('loading a new video set orders thumbnails and clears stale duplicate annotations', () => {
    const firstVideos = [
      makeVideo('a', { duplicateGroupId: 'old', thumbnails: ['thumb_2.jpg', 'thumb_01.jpg'] }),
      makeVideo('b'),
    ];
    useStore.getState().setDuplicateGroups([makeGroup()]);

    useStore.getState().setVideos(firstVideos);
    let state = useStore.getState();
    expect(state.videos[0]?.thumbnails).toEqual(['thumb_01.jpg', 'thumb_2.jpg']);
    expect(state.videos[1]).toBe(firstVideos[1]);
    expect(state.duplicateGroupsMode).toBe(false);
    expect(state.duplicateGroups).toEqual([]);

    useStore.getState().setDuplicateGroups([makeGroup()]);
    useStore.getState().setVideos([
      makeVideo('a', { thumbnails: ['thumb_2.jpg', 'thumb_01.jpg'] }),
      makeVideo('b'),
    ]);
    state = useStore.getState();
    expect(state.duplicateGroupsMode).toBe(true);
    expect(state.duplicateGroups).toHaveLength(1);
  });

  test('loading a different video set clears stale duplicate selection and review state', () => {
    const store = getStoreApi();
    store.setState({
      videos: [makeVideo('a'), makeVideo('b')],
      filteredVideos: [makeVideo('a'), makeVideo('b')],
      duplicateGroups: [makeGroup({ videoIds: ['a', 'b'] })],
      duplicateGroupsMode: true,
      duplicateFilter: true,
      reviewMode: true,
      reviewIndex: 1,
      reviewScopeIds: ['a', 'b'],
      activeReviewVideoPath: 'D:\\Media\\b.mp4',
      gridSelectionIds: new Set(['a', 'b']),
      gridSelectionAnchorId: 'b',
    });

    useStore.getState().setVideos([makeVideo('c', { path: 'D:\\Media\\c.mp4' })]);

    const state = useStore.getState();
    expect(state.videos.map((video) => video.id)).toEqual(['c']);
    expect(state.duplicateGroups).toEqual([]);
    expect(state.duplicateGroupsMode).toBe(false);
    expect(state.duplicateFilter).toBe(false);
    expect(state.reviewMode).toBe(false);
    expect(state.reviewIndex).toBe(0);
    expect(state.reviewScopeIds).toBeNull();
    expect(state.activeReviewVideoPath).toBeNull();
    expect(Array.from(state.gridSelectionIds)).toEqual([]);
    expect(state.gridSelectionAnchorId).toBeNull();
  });

  test('setting and undoing a review decision updates status, stats, and persisted cache payloads', async () => {
    useStore.getState().setDirectory('D:\\Media');
    useStore.getState().setVideos([
      makeVideo('a', { path: 'D:\\Media\\a.mp4' }),
      makeVideo('b', { path: 'D:\\Media\\b.mp4', status: 'keep' }),
    ]);

    useStore.getState().setVideoStatus('a', 'delete');
    await flushMicrotasks();

    let state = useStore.getState();
    expect(state.videos.find((video) => video.id === 'a')?.status).toBe('delete');
    expect(state.stats.delete).toBe(1);
    expect(state.undoStack).toHaveLength(1);
    expect(electronAPI.saveReviewState).toHaveBeenCalledWith(
      'D:\\Media',
      [{ id: 'a', path: 'D:\\Media\\a.mp4', changes: { status: 'delete' } }]
    );

    useStore.getState().undo();
    await flushMicrotasks();

    state = useStore.getState();
    expect(state.videos.find((video) => video.id === 'a')?.status).toBe('pending');
    expect(state.stats.delete).toBe(0);
    expect(state.undoStack).toHaveLength(0);
  });

  test('undo and redo walk one linear history covering status, rating, favourite and bookmarks', () => {
    useStore.getState().setDirectory('D:\\Media');
    useStore.getState().setVideos([makeVideo('a', { path: 'D:\\Media\\a.mp4', filename: 'a.mp4' })]);
    const store = useStore.getState();
    store.setVideoStatus('a', 'keep');
    store.setVideoRating('a', 4);
    store.toggleFavorite('a');
    store.addBookmark('a', 12);
    store.setVideoRating('a', 4); // no change, so no history entry

    expect(useStore.getState().undoStack.map((entry) => entry.label)).toEqual([
      'Keep · a.mp4', 'Rate 4 ★ · a.mp4', 'Favourite · a.mp4', 'Add bookmark · a.mp4',
    ]);

    for (let step = 0; step < 4; step += 1) useStore.getState().undo();
    expect(useStore.getState().videos[0]).toMatchObject({ status: 'pending', rating: 0, favorite: false, bookmarks: [] });
    expect(useStore.getState().undo()).toBeNull();

    useStore.getState().redo();
    useStore.getState().redo();
    expect(useStore.getState().videos[0]).toMatchObject({ status: 'keep', rating: 4, favorite: false });

    // A new edit drops what was left to redo.
    useStore.getState().setVideoStatus('a', 'delete');
    expect(useStore.getState().redoStack).toEqual([]);
    expect(useStore.getState().redo()).toBeNull();
  });

  test('Reset everything leaves the rating and favourite alone while those features are hidden', () => {
    useStore.getState().setDirectory('D:\\Media');
    useStore.getState().setVideos([makeVideo('a', { status: 'keep', rating: 5, favorite: true, bookmarks: [2] })]);
    useStore.setState({ settings: { ...useStore.getState().settings, features: { ...useStore.getState().settings.features, ratings: false, favorites: false } } });

    useStore.getState().resetVideoDecisions(['a']);

    expect(useStore.getState().videos[0]).toMatchObject({ status: 'pending', rating: 5, favorite: true, bookmarks: [] });
    expect(useStore.getState().undoStack.map((entry) => entry.label)).toEqual(['Reset everything · a.mp4']);
  });

  test('the Undo button is only offered for an edit that was recorded', () => {
    useStore.getState().setDirectory('D:\Media');
    useStore.getState().setVideos([makeVideo('a', { status: 'pending' }), makeVideo('b', { status: 'pending' })]);
    useStore.getState().setVideoStatus('a', 'keep');

    const noop = runWithUndoAction(() => useStore.getState().resetVideoDecisions(['b']));
    expect(noop.action).toBeUndefined();

    const real = runWithUndoAction(() => useStore.getState().setVideoStatus('b', 'delete'));
    real.action?.();
    expect(useStore.getState().videos.map((video) => video.status)).toEqual(['keep', 'pending']);
  });

  test('a toast held by the pointer keeps its remaining time until it is let go', () => {
    vi.useFakeTimers();
    try {
      useStore.getState().pushToast({ title: 'Saved', durationMs: 1000 });
      const id = useStore.getState().toasts[0].id;
      vi.advanceTimersByTime(600);
      useStore.getState().pauseToast(id);
      vi.advanceTimersByTime(5000);
      expect(useStore.getState().toasts).toHaveLength(1);

      useStore.getState().resumeToast(id);
      vi.advanceTimersByTime(399);
      expect(useStore.getState().toasts).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(useStore.getState().toasts).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  test('a batch edit is one entry, and undo says what it reverted in one replaceable toast', () => {
    useStore.getState().setDirectory('D:\\Media');
    useStore.getState().setVideos([
      makeVideo('a', { path: 'D:\\Media\\a.mp4' }),
      makeVideo('b', { path: 'D:\\Media\\b.mp4', status: 'delete' }),
    ]);
    useStore.getState().setVideoStatusesBatch(['a', 'b'], 'delete');

    expect(useStore.getState().undoStack.map((entry) => entry.label)).toEqual(['Delete · a.mp4']);
    useStore.getState().setVideoStatusesBatch(['a', 'b'], 'keep');
    useStore.getState().undo();
    useStore.getState().undo();

    const state = useStore.getState();
    expect(state.videos.map((video) => video.status)).toEqual(['pending', 'delete']);
    expect(state.toasts.filter((toast) => toast.replaceKey === 'undo-history')).toEqual([
      expect.objectContaining({ title: 'Undone', detail: 'Delete · a.mp4', actionLabel: 'Redo' }),
    ]);
  });

  test('retries review-state persistence after a worker request rejects', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    electronAPI.saveReviewState
      .mockRejectedValueOnce(new Error('cache worker failed'))
      .mockResolvedValueOnce(true);
    useStore.getState().setDirectory('D:\\Media');
    useStore.getState().setVideos([makeVideo('a', { path: 'D:\\Media\\a.mp4' })]);

    useStore.getState().setVideoStatus('a', 'keep');
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(750);

    expect(electronAPI.saveReviewState).toHaveBeenCalledTimes(2);
    expect(electronAPI.saveReviewState).toHaveBeenLastCalledWith(
      'D:\\Media',
      [{ id: 'a', path: 'D:\\Media\\a.mp4', changes: { status: 'keep' } }]
    );
    vi.useRealTimers();
  });

  describe('queued review saves when the loaded folders are replaced', () => {
    const changeSwitchers: Array<[string, () => Promise<void>]> = [
      ['setDirectory', () => useStore.getState().setDirectory('E:\\Other')],
      ['setDirectories', () => useStore.getState().setDirectories(['E:\\Other'])],
    ];

    // The store remembers toast dedupe keys for a few seconds, so each test gets its own clock.
    let testClock = 0;

    async function queueFailedSave() {
      vi.useFakeTimers();
      vi.setSystemTime(Date.now() + (testClock += 60_000));
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      useStore.getState().setDirectory('D:\\Media');
      useStore.getState().setVideos([makeVideo('a', { path: 'D:\\Media\\a.mp4' })]);
      useStore.getState().setVideoStatus('a', 'keep');
      await vi.advanceTimersByTimeAsync(0);
      expect(electronAPI.saveReviewState).toHaveBeenCalledTimes(1);
    }

    const droppedTitles = () => useStore.getState().toasts.map((toast) => toast.title);

    afterEach(() => {
      vi.useRealTimers();
    });

    test.each(changeSwitchers)('%s keeps the old cache session until the final save finishes', async (_name, switchFolders) => {
      electronAPI.saveReviewState.mockResolvedValueOnce(false);
      await queueFailedSave();
      let finishSave!: (saved: boolean) => void;
      electronAPI.saveReviewState.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finishSave = resolve; }));
      const changedDirectories: string[] = [];
      const unsubscribe = useStore.subscribe((state) => {
        if (state.directory !== 'D:\\Media') changedDirectories.push(state.directory!);
      });
      try {
        const switching = switchFolders();
        await vi.advanceTimersByTimeAsync(0);
        expect(useStore.getState().directory).toBe('D:\\Media');
        expect(changedDirectories).toEqual([]);
        finishSave(true);
        await switching;
        await vi.advanceTimersByTimeAsync(0);
        expect(useStore.getState().directory).toBe('E:\\Other');
      } finally {
        unsubscribe();
        finishSave(true);
        await vi.advanceTimersByTimeAsync(0);
      }
    });

    test.each(changeSwitchers)('%s saves the queued changes once more before dropping them', async (_name, switchFolders) => {
      electronAPI.saveReviewState.mockRejectedValueOnce(new Error('cache worker failed'));
      await queueFailedSave();

      switchFolders();
      await vi.advanceTimersByTimeAsync(750);

      expect(electronAPI.saveReviewState).toHaveBeenCalledTimes(2);
      expect(electronAPI.saveReviewState).toHaveBeenLastCalledWith(
        'D:\\Media',
        [{ id: 'a', path: 'D:\\Media\\a.mp4', changes: { status: 'keep' } }],
      );
      expect(droppedTitles()).not.toContain('Decisions not saved');
    });

    test('concurrent flushes wait for the same final save and report its failure', async () => {
      electronAPI.saveReviewState.mockResolvedValueOnce(false);
      await queueFailedSave();
      let finishSave!: (saved: boolean) => void;
      electronAPI.saveReviewState.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finishSave = resolve; }));
      const first = flushPendingReviewSaves();
      let secondFinished = false;
      const second = flushPendingReviewSaves().then((count) => { secondFinished = true; return count; });
      try {
        await vi.advanceTimersByTimeAsync(0);
        expect(secondFinished).toBe(false);
      } finally {
        finishSave(false);
      }
      expect(await first).toBe(1);
      expect(await second).toBe(1);
      expect(electronAPI.saveReviewState).toHaveBeenCalledTimes(2);
    });

    test('a decision made during the final save cannot be overwritten by the older decision', async () => {
      electronAPI.saveReviewState.mockResolvedValueOnce(false);
      await queueFailedSave();
      let storedStatus = 'pending';
      let finishOldSave!: () => void;
      electronAPI.saveReviewState.mockImplementation((_directory, updates) => {
        const status = updates[0].changes.status;
        if (status === 'keep') {
          return new Promise<boolean>((resolve) => {
            finishOldSave = () => { storedStatus = status; resolve(true); };
          });
        }
        storedStatus = status;
        return Promise.resolve(true);
      });
      const switching = useStore.getState().setDirectory('E:\\Other');
      await vi.advanceTimersByTimeAsync(0);
      useStore.getState().setVideoStatus('a', 'delete');
      await vi.advanceTimersByTimeAsync(0);
      finishOldSave();
      await switching;
      await flushPendingReviewSaves();

      expect(storedStatus).toBe('delete');
    });

    test.each(changeSwitchers)('%s waits for an initial save and retries it before changing folders', async (_name, switchFolders) => {
      useStore.getState().setDirectory('D:\\Media');
      useStore.getState().setVideos([makeVideo('a', { path: 'D:\\Media\\a.mp4' })]);
      let finishSave!: (saved: boolean) => void;
      electronAPI.saveReviewState.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finishSave = resolve; }));
      useStore.getState().setVideoStatus('a', 'keep');
      const switching = switchFolders();
      expect(useStore.getState().directory).toBe('D:\\Media');
      finishSave(false);
      await switching;

      expect(electronAPI.saveReviewState).toHaveBeenCalledTimes(2);
      expect(useStore.getState().directory).toBe('E:\\Other');
    });

    test('switching folders waits for a running retry without writing an older decision afterward', async () => {
      electronAPI.saveReviewState.mockResolvedValueOnce(false);
      await queueFailedSave();
      let finishRetry!: (saved: boolean) => void;
      electronAPI.saveReviewState.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finishRetry = resolve; }));
      await vi.advanceTimersByTimeAsync(750);
      useStore.getState().setVideoStatus('a', 'delete');
      const switching = useStore.getState().setDirectory('E:\\Other');
      expect(useStore.getState().directory).toBe('D:\\Media');
      finishRetry(true);
      await switching;

      expect(electronAPI.saveReviewState).toHaveBeenCalledTimes(3);
      expect(electronAPI.saveReviewState).toHaveBeenLastCalledWith(
        'D:\\Media', [{ id: 'a', path: 'D:\\Media\\a.mp4', changes: { status: 'delete' } }],
      );
      expect(useStore.getState().directory).toBe('E:\\Other');
    });

    test('a retry due during a newer save does not replay the superseded decision', async () => {
      electronAPI.saveReviewState.mockResolvedValueOnce(false);
      await queueFailedSave();
      let storedStatus = 'pending';
      let finishSave!: () => void;
      electronAPI.saveReviewState.mockImplementation((_directory, updates) => {
        const status = updates[0].changes.status;
        if (status === 'delete') return new Promise<boolean>((resolve) => {
          finishSave = () => { storedStatus = status; resolve(true); };
        });
        storedStatus = status;
        return Promise.resolve(true);
      });
      useStore.getState().setVideoStatus('a', 'delete');
      await vi.advanceTimersByTimeAsync(750);
      finishSave();
      await vi.advanceTimersByTimeAsync(0);
      await flushPendingReviewSaves();

      expect(storedStatus).toBe('delete');
    });

    test.each(changeSwitchers)('%s warns when the last save also fails', async (_name, switchFolders) => {
      electronAPI.saveReviewState
        .mockRejectedValueOnce(new Error('cache worker failed'))
        .mockResolvedValueOnce(false);
      await queueFailedSave();

      switchFolders();
      await vi.advanceTimersByTimeAsync(750);

      expect(droppedTitles()).toContain('Decisions not saved');
    });

    test.each(changeSwitchers)('%s does not save again when nothing is queued', async (_name, switchFolders) => {
      useStore.getState().setDirectory('D:\\Media');
      useStore.getState().setVideos([makeVideo('a', { path: 'D:\\Media\\a.mp4' })]);
      useStore.getState().setVideoStatus('a', 'keep');
      await flushMicrotasks();

      switchFolders();
      await flushMicrotasks();

      expect(electronAPI.saveReviewState).toHaveBeenCalledTimes(1);
      expect(droppedTitles()).not.toContain('Decisions not saved');
    });
  });

  test('an older failed save never overwrites a newer saved decision', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const saved: string[] = [];
    let failFirst!: (err: Error) => void;
    electronAPI.saveReviewState.mockImplementationOnce(() => new Promise<boolean>((_resolve, reject) => { failFirst = reject; }));
    electronAPI.saveReviewState.mockImplementation(async (_dir, updates) => {
      saved.push(updates[0].changes.status);
      return true;
    });
    useStore.getState().setDirectory('D:\\Media');
    useStore.getState().setVideos([makeVideo('a', { path: 'D:\\Media\\a.mp4' })]);
    useStore.getState().setVideoStatus('a', 'keep');
    useStore.getState().setVideoStatus('a', 'delete');
    failFirst(new Error('late failure'));
    await vi.advanceTimersByTimeAsync(5_000);

    expect(saved[saved.length - 1]).toBe('delete');
    vi.useRealTimers();
  });

  test('quit flush waits for a first save that fails late and retries it', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let failFirst!: (err: Error) => void;
    electronAPI.saveReviewState.mockImplementationOnce(() => new Promise<boolean>((_resolve, reject) => { failFirst = reject; }));
    useStore.getState().setDirectory('D:\\Media');
    useStore.getState().setVideos([makeVideo('a', { path: 'D:\\Media\\a.mp4' })]);
    useStore.getState().setVideoStatus('a', 'keep');

    const flushing = flushPendingReviewSaves();
    failFirst(new Error('late failure'));
    expect(await flushing).toBe(0);
    expect(electronAPI.saveReviewState).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  test('retries failed review-state saves independently for multiple roots', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    electronAPI.saveReviewState
      .mockRejectedValueOnce(new Error('first cache worker failed'))
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    useStore.getState().setDirectories(['D:\\Media', 'E:\\Clips']);
    useStore.getState().setVideos([
      makeVideo('a', { path: 'D:\\Media\\a.mp4' }),
      makeVideo('b', { path: 'E:\\Clips\\b.mp4' }),
    ]);

    useStore.getState().setVideoStatusesBatch(['a', 'b'], 'keep');
    await flushMicrotasks();
    await vi.advanceTimersByTimeAsync(750);

    expect(electronAPI.saveReviewState.mock.calls.slice(0, 2)).toEqual([
      ['D:\\Media', [{ id: 'a', path: 'D:\\Media\\a.mp4', changes: { status: 'keep' } }]],
      ['E:\\Clips', [{ id: 'b', path: 'E:\\Clips\\b.mp4', changes: { status: 'keep' } }]],
    ]);
    expect(electronAPI.saveReviewState.mock.calls.slice(2)).toEqual(expect.arrayContaining([
      ['D:\\Media', [{ id: 'a', path: 'D:\\Media\\a.mp4', changes: { status: 'keep' } }]],
      ['E:\\Clips', [{ id: 'b', path: 'E:\\Clips\\b.mp4', changes: { status: 'keep' } }]],
    ]));
    expect(electronAPI.saveReviewState).toHaveBeenCalledTimes(4);
    vi.useRealTimers();
  });

  test('public filter actions change the visible review list and reset the review cursor', () => {
    useStore.getState().setVideos([
      makeVideo('a', { favorite: true, rating: 5 }),
      makeVideo('b', { favorite: false, rating: 3 }),
      makeVideo('c', { favorite: true, rating: 2 }),
    ]);
    useStore.getState().setReviewIndex(2);

    useStore.getState().setFavoritesFilter(true);
    useStore.getState().setMinRatingFilter(4);

    const state = useStore.getState();
    expect(state.reviewIndex).toBe(0);
    expect(state.filteredVideos.map((video) => video.id)).toEqual(['a']);
  });

  test('saving unrelated settings changes preserves the active sort and grouping state', () => {
    useStore.getState().setSortBy('size');
    useStore.getState().setSortOrder('desc');
    useStore.getState().setGroupByFolder(false);

    useStore.getState().updateSettings({
      ...useStore.getState().settings,
      hardwareAccel: !useStore.getState().settings.hardwareAccel,
    });

    const state = useStore.getState();
    expect(state.sortBy).toBe('size');
    expect(state.sortOrder).toBe('desc');
    expect(state.groupByFolder).toBe(false);
  });

  test('required features stay enabled even if settings updates try to turn them off', () => {
    const { settings, updateSettings } = useStore.getState();

    updateSettings({
      ...settings,
      features: {
        ...settings.features,
        ratings: false,
        favorites: false,
        codecBadges: false,
        compatibilityCheck: false,
        globalMute: false,
        nextUndecided: false,
      },
    });

    expect(useStore.getState().settings.features).toEqual({
      ...settings.features,
      ratings: false,
      favorites: false,
      codecBadges: true,
      compatibilityCheck: true,
      globalMute: true,
      nextUndecided: true,
    });
  });

  test('duplicate result actions annotate videos and allow a manual keeper override through the store API', () => {
    useStore.getState().setVideos([
      makeVideo('a', { path: 'D:\\Media\\z.mp4', width: 1280, height: 720, sizeBytes: 100 }),
      makeVideo('b', { path: 'D:\\Media\\a.mp4', width: 1920, height: 1080, sizeBytes: 150 }),
      makeVideo('c', { path: 'D:\\Media\\c.mp4', width: 640, height: 480, sizeBytes: 80 }),
    ]);

    useStore.getState().setDuplicateGroups([
      makeGroup({ videoIds: ['a', 'b'], suggestedKeeperId: null }),
      makeGroup({ id: 'group-2', videoIds: ['b', 'c'], suggestedKeeperId: null, reason: 'Other' }),
    ]);

    let state = useStore.getState();
    expect(state.duplicateGroupsMode).toBe(true);
    expect(state.duplicateGroups[0]?.suggestedKeeperId).toBe('b');
    expect(state.videos.find((video) => video.id === 'b')?.duplicateSuggestedKeeper).toBe(true);
    const unrelatedGroup = state.duplicateGroups[1];
    const unrelatedVideo = state.videos.find((video) => video.id === 'c');
    const unrelatedFilteredVideo = state.filteredVideos.find((video) => video.id === 'c');

    useStore.getState().setManualDuplicateKeeper('group-1', 'a');
    state = useStore.getState();
    expect(state.duplicateGroups[0]?.manualSuggestedKeeperId).toBe('a');
    expect(state.duplicateGroups[0]?.suggestedKeeperId).toBe('a');
    expect(state.videos.find((video) => video.id === 'a')?.duplicateSuggestedKeeper).toBe(true);
    expect(state.duplicateGroups[1]).toBe(unrelatedGroup);
    expect(state.videos.find((video) => video.id === 'c')).toBe(unrelatedVideo);
    expect(state.filteredVideos.find((video) => video.id === 'c')).toBe(unrelatedFilteredVideo);
  });

  test('review entry and deleted-video removal keep navigation and duplicate groups consistent', () => {
    useStore.getState().setVideos([
      makeVideo('a', { path: 'D:\\Media\\a.mp4' }),
      makeVideo('b', { path: 'D:\\Media\\b.mp4' }),
      makeVideo('c', { path: 'D:\\Media\\c.mp4' }),
    ]);
    useStore.getState().setDuplicateGroups([
      makeGroup({ videoIds: ['a', 'b'], suggestedKeeperId: 'b' }),
      makeGroup({ id: 'group-2', videoIds: ['b', 'c'], suggestedKeeperId: 'b', reason: 'Other' }),
    ]);

    useStore.getState().enterReviewAndPlay('b', ['c', 'b']);
    useStore.getState().setGridSelectionIds(new Set(['a', 'b', 'c']));
    useStore.getState().setGridSelectionAnchorId('b');
    let state = useStore.getState();
    expect(state.reviewMode).toBe(true);
    expect(state.reviewScopeIds).toEqual(['c', 'b']);
    expect(state.reviewIndex).toBe(1);
    expect(state.activeReviewVideoPath).toBe('D:\\Media\\b.mp4');

    useStore.getState().removeDeletedVideos(['D:\\Media\\b.mp4']);
    state = useStore.getState();
    expect(state.videos.map((video) => video.id)).toEqual(['a', 'c']);
    expect(state.duplicateGroups).toEqual([]);
    expect(state.duplicateGroupsMode).toBe(false);
    expect(state.reviewMode).toBe(false);
    expect(state.reviewIndex).toBe(0);
    expect(state.reviewScopeIds).toBeNull();
    expect(state.activeReviewVideoPath).toBeNull();
    expect(Array.from(state.gridSelectionIds)).toEqual(['a', 'c']);
    expect(state.gridSelectionAnchorId).toBeNull();
  });

  test('review keeps its entry scope when a status filter drops decided videos', () => {
    useStore.getState().setVideos([
      makeVideo('a', { path: 'D:\\Media\\a.mp4' }),
      makeVideo('b', { path: 'D:\\Media\\b.mp4' }),
    ]);
    useStore.getState().setStatusFilter('pending');
    useStore.getState().setReviewMode(true);
    useStore.getState().setVideoStatus('a', 'keep');
    useStore.getState().setReviewIndex(1);

    expect(useStore.getState().filteredVideos.map((video) => video.id)).toEqual(['b']);
    expect(useStore.getState().activeReviewVideoPath).toBe('D:\\Media\\b.mp4');
  });

  test('ignored duplicate pair settings are normalized and persisted through the public settings actions', async () => {
    useStore.getState().addIgnoredDuplicatePairs(['ABCDEFABCDEFABCD|0011223344556677', 'bad']);
    await flushMicrotasks();
    expect(useStore.getState().settings.duplicates.ignoredDuplicatePairs).toEqual([
      '0011223344556677|abcdefabcdefabcd',
    ]);

    useStore.getState().removeIgnoredDuplicatePairs(['0011223344556677|ABCDEFABCDEFABCD']);
    await flushMicrotasks();
    expect(useStore.getState().settings.duplicates.ignoredDuplicatePairs).toEqual([]);

    useStore.getState().addIgnoredDuplicatePairs(['0011223344556677|ABCDEFABCDEFABCD']);
    await flushMicrotasks();
    useStore.getState().clearIgnoredDuplicatePairs();
    await flushMicrotasks();
    expect(useStore.getState().settings.duplicates.ignoredDuplicatePairs).toEqual([]);
    expect(electronAPI.saveConfig).toHaveBeenCalled();
  });

  test('loading persisted legacy settings prunes stale recents, migrates invalid fields, and saves the cleaned config', async () => {
    electronAPI.getConfig.mockResolvedValue({
      theme: 'light',
      keyKeep: 'K',
      appMode: 'legacy',
      cacheLocation: 'unknown',
      autoPruneMissingSubfolderCache: 'broken',
      removeEmptyFoldersAfterDelete: 'broken',
      recentDirectories: ['D:\\Keep', 'D:\\Missing'],
      recentDirectoryTimestamps: {
        'D:\\Keep': 111,
        'D:\\Missing': 222,
      },
      recentSessions: [
        { folders: ['D:\\Keep', 'D:\\Missing'], includeSubfolders: true, openedAt: 333 },
        { folders: ['D:\\Missing'], includeSubfolders: true, openedAt: 222 },
      ],
      duplicates: {
        comparisonMode: 'broken',
        sampleCount: 6,
        ignoredDuplicatePairs: ['ABCDEFABCDEFABCD|0011223344556677', 'bad'],
      },
    });
    // The drive is there, so D:\Missing was deleted rather than offline.
    electronAPI.validateDroppedPath.mockImplementation(async (target: string) => ({
      valid: target === 'D:\\Keep' || target === 'D:\\',
      isDirectory: target === 'D:\\Keep' || target === 'D:\\',
    }));

    await useStore.getState().loadSettings();

    const { settings } = useStore.getState();
    expect(settings.theme).toBe('light');
    expect(settings.keyKeep).toEqual({ key: 'k', ctrl: false, shift: false, alt: false });
    expect(settings.cacheLocation).toBe('centralised');
    expect(settings.autoPruneMissingSubfolderCache).toBe(false);
    expect(settings.removeEmptyFoldersAfterDelete).toBe(false);
    // A session with one missing folder survives; one with none left is dropped.
    expect(settings.recentSessions).toEqual([{ folders: ['D:\\Keep', 'D:\\Missing'], includeSubfolders: true, openedAt: 333 }]);
    // The lists leave the missing folder out.
    expect([...useStore.getState().unreachableFolders]).toEqual(['d:\\missing']);
    expect(settings.duplicates.comparisonMode).toBe('phash');
    expect(settings.duplicates.sampleCount).toBe(3);
    expect(settings.duplicates.ignoredDuplicatePairs).toEqual(['abcdefabcdefabcd|0011223344556677']);
    expect(electronAPI.saveConfig).toHaveBeenCalledWith(expect.objectContaining({ cacheLocation: 'centralised' }));
    // Only changed keys are sent; main merges them, so keys left for older versions stay on disk.
    expect(electronAPI.saveConfig.mock.calls[electronAPI.saveConfig.mock.calls.length - 1]?.[0]).not.toHaveProperty('recentDirectories');
  });

  describe('settings saves', () => {
    test('send only changed keys, read when the write starts, so a queued save sends the newest value', async () => {
      let releaseFirst: (ok: boolean) => void = () => {};
      electronAPI.saveConfig.mockImplementationOnce(() => new Promise<boolean>((resolve) => { releaseFirst = resolve; }));
      useStore.setState({ persistedSettings: { ...useStore.getState().settings } });

      useStore.getState().updateSettings({ thumbsPerVideo: 4 });
      const first = persistSettings();
      await vi.waitFor(() => expect(electronAPI.saveConfig).toHaveBeenCalledTimes(1));
      // Changed while the first write is still in flight: queued, and sent with the newest values.
      useStore.getState().updateSettings({ thumbsPerVideo: 2 });
      const second = persistSettings();
      useStore.getState().updateSettings({ thumbsPerVideo: 9, globalMute: true });
      const third = persistSettings();
      releaseFirst(true);

      await expect(first).resolves.toBe(true);
      await expect(second).resolves.toBe(true);
      await expect(third).resolves.toBe(true);
      expect(electronAPI.saveConfig.mock.calls.map(([patch]) => patch)).toEqual([
        { thumbsPerVideo: 4 },
        { thumbsPerVideo: 9, globalMute: true },
      ]);
    });

    test('a false result is reported and the keys are sent again with the next save', async () => {
      useStore.setState({ persistedSettings: { ...useStore.getState().settings } });
      electronAPI.saveConfig.mockResolvedValueOnce(false);
      useStore.getState().updateSettings({ thumbsPerVideo: 2 });

      await expect(persistSettings()).resolves.toBe(false);
      await expect(useStore.getState().saveSettings()).resolves.toBeUndefined();
      expect(electronAPI.saveConfig.mock.calls.map(([patch]) => patch)).toEqual([
        { thumbsPerVideo: 2 },
        { thumbsPerVideo: 2 },
      ]);

      electronAPI.saveConfig.mockResolvedValueOnce(false);
      useStore.getState().updateSettings({ thumbsPerVideo: 1 });
      await expect(useStore.getState().saveSettings()).rejects.toThrow('Settings could not be saved');
    });
  });

  describe('settings saved while they are still loading', () => {
    const onDisk = { cacheLocation: 'distributed', thumbsPerVideo: 9, recentSessions: [{ folders: ['D:\\A'], includeSubfolders: true, openedAt: 1 }] };

    test('a save before the settings are read waits, so defaults never replace the values on disk', async () => {
      let resolveConfig: (config: unknown) => void = () => {};
      electronAPI.getConfig.mockReturnValue(new Promise((resolve) => { resolveConfig = resolve; }));
      const loading = useStore.getState().loadSettings();
      const save = persistSettings();
      await Promise.resolve();
      expect(electronAPI.saveConfig).not.toHaveBeenCalled();

      resolveConfig(onDisk);
      await Promise.all([loading, save]);
      for (const [patch] of electronAPI.saveConfig.mock.calls) {
        expect(patch).not.toHaveProperty('cacheLocation');
        expect(patch).not.toHaveProperty('thumbsPerVideo');
      }
      expect(useStore.getState().settings.cacheLocation).toBe('distributed');
    });

    test('a change made while the recent folders are checked is kept and sends no defaults', async () => {
      let answer: (result: { valid: boolean; isDirectory: boolean }) => void = () => {};
      electronAPI.getConfig.mockResolvedValue(onDisk);
      electronAPI.validateDroppedPath.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
      const loading = useStore.getState().loadSettings();
      await vi.waitFor(() => expect(electronAPI.validateDroppedPath).toHaveBeenCalled());

      useStore.getState().updateSettings({ globalMute: true });
      await persistSettings();
      const patch = electronAPI.saveConfig.mock.calls[0][0];
      expect(patch).toHaveProperty('globalMute', true);
      expect(patch).not.toHaveProperty('cacheLocation');
      expect(patch).not.toHaveProperty('thumbsPerVideo');
      expect(patch).not.toHaveProperty('recentSessions');

      answer({ valid: true, isDirectory: true });
      await loading;
      expect(useStore.getState().settings).toMatchObject({ ...onDisk, globalMute: true });
    });
  });

  describe('saved sessions', () => {
    const A = 'D:\\A';
    const B = 'E:\\B';
    const C = 'F:\\C';

    test('Close Session clears the session to reopen but keeps it in the recents', async () => {
      await useStore.getState().setDirectory(A);
      await useStore.getState().setDirectory(null);

      const { settings } = useStore.getState();
      expect(settings.lastSession).toBeNull();
      expect(settings.recentSessions.map((recent) => recent.folders)).toEqual([[A]]);
      await vi.waitFor(() => expect(electronAPI.saveConfig).toHaveBeenLastCalledWith(expect.objectContaining({ lastSession: null })));
    });

    test('changing the subfolder choice updates the open session', async () => {
      await useStore.getState().setDirectory(A);
      useStore.getState().setIncludeSubfolders(false);

      const { settings } = useStore.getState();
      expect(settings.lastSession).toEqual({ folders: [A], includeSubfolders: false });
      expect(settings.recentSessions).toEqual([expect.objectContaining({ folders: [A], includeSubfolders: false })]);
    });

    test('reopening opens the reachable folders, reports the rest and keeps them in the session', async () => {
      electronAPI.validateDroppedPath.mockImplementation(async (target: string) => ({
        valid: target !== B,
        isDirectory: target !== B,
      }));

      await expect(useStore.getState().reopenSession({ folders: [A, B, C], includeSubfolders: false })).resolves.toBe(true);

      const state = useStore.getState();
      expect(state.directories).toEqual([A, C]);
      expect(state.includeSubfolders).toBe(false);
      expect(state.settings.lastSession).toEqual({ folders: [A, B, C], includeSubfolders: false });
      expect(state.toasts).toEqual([expect.objectContaining({ title: '1 folder not opened', kind: 'warning' })]);
      expect([...state.unreachableFolders]).toEqual(['e:\\b']);

      // Once the drive is back, the folder is shown again.
      electronAPI.validateDroppedPath.mockResolvedValue({ valid: true, isDirectory: true });
      await useStore.getState().reopenSession({ folders: [A, B, C], includeSubfolders: false });
      expect(useStore.getState().unreachableFolders.size).toBe(0);
    });

    test('a session none of whose folders can be reached is not opened', async () => {
      electronAPI.validateDroppedPath.mockResolvedValue({ valid: false, isDirectory: false });

      await expect(useStore.getState().reopenSession({ folders: [A, B], includeSubfolders: true })).resolves.toBe(false);

      expect(useStore.getState().directories).toEqual([]);
      expect(useStore.getState().toasts).toEqual([expect.objectContaining({ title: 'Folders unavailable' })]);
    });

    test('removing a folder keeps the others loaded and updates the session', async () => {
      await useStore.getState().openSession({ folders: [A, B, C], includeSubfolders: true });
      await useStore.getState().removeDirectory(B);

      const { directories, settings } = useStore.getState();
      expect(directories).toEqual([A, C]);
      expect(settings.lastSession?.folders).toEqual([A, C]);
      expect(settings.recentSessions.map((recent) => recent.folders)).toEqual([[A, C]]);
    });

    test('a folder opened while the settings are still loading stays the session to reopen', async () => {
      let resolveConfig: (config: unknown) => void = () => {};
      electronAPI.getConfig.mockReturnValue(new Promise((resolve) => { resolveConfig = resolve; }));
      const loading = useStore.getState().loadSettings();

      await useStore.getState().setDirectory(A);
      resolveConfig({ lastSession: { folders: [B], includeSubfolders: true }, recentSessions: [{ folders: [B], includeSubfolders: true, openedAt: 1 }] });
      electronAPI.validateDroppedPath.mockResolvedValue({ valid: true, isDirectory: true });
      await loading;

      const { settings } = useStore.getState();
      expect(settings.lastSession?.folders).toEqual([A]);
      expect(settings.recentSessions.map((recent) => recent.folders)).toEqual([[A], [B]]);
    });

    test('a session closed while the settings are still loading stays closed', async () => {
      let resolveConfig: (config: unknown) => void = () => {};
      electronAPI.getConfig.mockReturnValue(new Promise((resolve) => { resolveConfig = resolve; }));
      const loading = useStore.getState().loadSettings();

      await useStore.getState().setDirectory(A);
      await useStore.getState().setDirectory(null);
      resolveConfig({ lastSession: { folders: [B], includeSubfolders: true } });
      await loading;

      expect(useStore.getState().settings.lastSession).toBeNull();
    });

    test('opening a folder by hand clears its unavailable mark', async () => {
      useStore.setState({ unreachableFolders: new Set([folderKey(A)]) });

      await useStore.getState().setDirectory(A);

      expect(useStore.getState().unreachableFolders.size).toBe(0);
    });

    test('the last loaded folder cannot be removed from the session', async () => {
      await useStore.getState().setDirectory(A);
      await useStore.getState().removeDirectory(A);

      expect(useStore.getState().directories).toEqual([A]);
    });

    test('while nothing runs, removing a folder drops its videos in place and keeps the rest as they are', async () => {
      const unloadDirectory = vi.fn().mockResolvedValue(true);
      Object.assign(electronAPI, { unloadDirectory });
      const kept = makeVideo('kept', { status: 'keep' }, A);
      const dropped = makeVideo('dropped', {}, B);
      await useStore.getState().openSession({ folders: [A, B], includeSubfolders: true });
      useStore.getState().setVideos([kept, dropped]);
      useStore.getState().setFolderFilter({ path: B, includeSubfolders: true });

      await useStore.getState().removeDirectory(B);

      const state = useStore.getState();
      expect(unloadDirectory).toHaveBeenCalledWith(B);
      expect(state.directories).toEqual([A]);
      expect(state.videos.map((video) => video.id)).toEqual(['kept']);
      expect(state.videos[0].status).toBe('keep');
      // A filter on the removed folder would hide everything that is left.
      expect(state.folderFilter).toBeNull();
    });

    test('during processing, removing a folder leaves its videos for the rescan that follows', async () => {
      const unloadDirectory = vi.fn().mockResolvedValue(true);
      Object.assign(electronAPI, { unloadDirectory });
      await useStore.getState().openSession({ folders: [A, B], includeSubfolders: true });
      useStore.getState().setVideos([makeVideo('a', {}, A), makeVideo('b', {}, B)]);
      useStore.setState({ isGenerating: true });

      await useStore.getState().removeDirectory(B);

      expect(unloadDirectory).not.toHaveBeenCalled();
      expect(useStore.getState().directories).toEqual([A]);
      expect(useStore.getState().videos).toHaveLength(2);
    });

    test('when main refuses to unload a folder, its videos stay for the rescan', async () => {
      Object.assign(electronAPI, { unloadDirectory: vi.fn().mockResolvedValue(false) });
      await useStore.getState().openSession({ folders: [A, B], includeSubfolders: true });
      useStore.getState().setVideos([makeVideo('a', {}, A), makeVideo('b', {}, B)]);

      await useStore.getState().removeDirectory(B);

      expect(useStore.getState().directories).toEqual([A]);
      expect(useStore.getState().videos).toHaveLength(2);
    });
  });
});
