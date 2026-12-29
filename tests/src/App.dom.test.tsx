// @vitest-environment jsdom

import React from 'react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import useStore from '../../src/store';
import { copyTextToClipboard } from '../../src/components/ContextMenu';
import { finishOutboundFileDrag, startVideoFileDrag } from '../../src/fileDrag';
import { RELEASES } from '../../src/whats-new';
import { resetPerfDevMock } from '../helpers/perfDevMock';
import { makeDuplicateGroup, makeVideo } from '../helpers/videoFactory';
import type {
  DuplicateProgress,
  ThumbReadyEvent,
  UpdateInfo,
  VideoStore,
  Video,
} from '../../src/types';

vi.mock('../../src/components/Sidebar', async () => {
  const ReactModule = await import('react');
  const storeModule = await import('../../src/store');
  const MockSidebar = (props: {
    onFindDuplicates?: () => void;
    onFindPartialClips?: () => void;
    onSwitchDuplicateMethod?: () => void;
    onCloseSession?: () => void;
    onToggleTheme?: () => void;
    collapsed?: boolean;
    onCollapsedChange?: (collapsed: boolean) => void;
    folderPaneOpen?: boolean;
    onToggleFolderPane?: () => void;
  }) => {
    const duplicateProgress = storeModule.default((state) => state.duplicateProgress);
    return ReactModule.createElement(ReactModule.Fragment, null,
      ReactModule.createElement(
        'div',
        { 'data-testid': 'sidebar-progress' },
        duplicateProgress ? `${duplicateProgress.stage}:${duplicateProgress.current}/${duplicateProgress.total}` : 'none'
      ),
      ReactModule.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'sidebar-find-duplicates',
          onClick: props.onFindDuplicates,
        },
        'Find duplicates'
      ),
      ReactModule.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'sidebar-find-partial-clips',
          onClick: props.onFindPartialClips,
        },
        'Find partial clips'
      ),
      ReactModule.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'sidebar-switch-duplicate-method',
          onClick: props.onSwitchDuplicateMethod,
        },
        'Switch method'
      ),
      ReactModule.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'sidebar-close-session',
          onClick: props.onCloseSession,
        },
        'Close'
      ),
      ReactModule.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'sidebar-toggle-theme',
          onClick: props.onToggleTheme,
        },
        'Toggle theme'
      ),
      ReactModule.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'sidebar-toggle-folder-pane',
          'data-collapsed': String(Boolean(props.collapsed)),
          'data-folder-open': String(Boolean(props.folderPaneOpen)),
          onClick: props.onToggleFolderPane,
        },
        'Toggle folder pane'
      ),
      ReactModule.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'sidebar-toggle-collapsed',
          onClick: () => props.onCollapsedChange?.(!props.collapsed),
        },
        'Toggle sidebar collapsed'
      )
    );
  };
  return { default: MockSidebar };
});

vi.mock('../../src/components/GridMode', async () => {
  const ReactModule = await import('react');
  const storeModule = await import('../../src/store');
  let mountCount = 0;
  const MockGridMode = (props: { onReviewFolder?: (folderPath: string) => void; onRegenerateThumbnails?: (videos: Video[]) => void }) => {
    const mountIdRef = ReactModule.useRef<number | null>(null);
    if (mountIdRef.current === null) {
      mountCount += 1;
      mountIdRef.current = mountCount;
    }
    const allVideos = storeModule.default((state) => state.videos);
    const firstVideo = allVideos[0] ?? null;
    const text = firstVideo
      ? `thumbs:${firstVideo.thumbnails.length}|codec:${firstVideo.videoCodec ?? 'none'}|compat:${firstVideo.compatible ? 'yes' : 'no'}`
      : 'empty';
    return ReactModule.createElement(ReactModule.Fragment, null,
      ReactModule.createElement('div', { 'data-testid': 'grid-state', 'data-mount-id': String(mountIdRef.current) }, text),
      ReactModule.createElement('button', {
        type: 'button',
        'data-testid': 'grid-review-folder',
        onClick: () => props.onReviewFolder?.('D:\\Media\\Trips'),
      }, 'Review folder'),
      ReactModule.createElement('button', {
        type: 'button',
        'data-testid': 'grid-regen-small',
        onClick: () => props.onRegenerateThumbnails?.(allVideos.slice(0, 2)),
      }, 'Regen small'),
      ReactModule.createElement('button', {
        type: 'button',
        'data-testid': 'grid-regen-large',
        onClick: () => props.onRegenerateThumbnails?.(allVideos.slice(0, 12)),
      }, 'Regen large'));
  };
  return { default: MockGridMode };
});

vi.mock('../../src/components/ReviewMode', () => ({
  default: () => <div data-testid="review-mode">Review Mode</div>,
}));

vi.mock('../../src/components/EmptyState', () => ({
  default: () => <div data-testid="empty-state">Empty State</div>,
}));

vi.mock('../../src/components/SettingsModal', async () => {
  const ReactModule = await import('react');
  const storeModule = await import('../../src/store');
  return {
    default: (props: { initialTab?: string }) => {
      const isOpen = storeModule.default((state) => state.isSettingsModalOpen);
      if (!isOpen) return null;
      return ReactModule.createElement('div', { 'data-testid': 'settings-modal' }, props.initialTab ?? 'interface');
    },
  };
});

vi.mock('../../src/components/DuplicateGroupsView', async () => {
  const ReactModule = await import('react');
  let mountCount = 0;
  return {
    default: () => {
      const mountIdRef = ReactModule.useRef<number | null>(null);
      if (mountIdRef.current === null) {
        mountCount += 1;
        mountIdRef.current = mountCount;
      }
      return <div data-testid="duplicate-groups" data-mount-id={String(mountIdRef.current)}>Duplicate Groups</div>;
    },
  };
});

vi.mock('../../src/components/ShortcutsHelp', () => ({
  default: () => <div data-testid="shortcuts-help">Shortcuts Help</div>,
}));

vi.mock('../../src/components/ContextMenu', () => ({
  default: () => null,
  copyTextToClipboard: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../src/components/DocumentationModal', () => ({
  default: (props: {
    onOpenSettings?: (tab: string) => void;
    onOpenShortcutsHelp?: () => void;
  }) => (
    <div data-testid="documentation-modal">
      Documentation Modal
      <button type="button" data-testid="docs-open-duplicates" onClick={() => props.onOpenSettings?.('duplicates')}>
        Open duplicate settings
      </button>
      <button type="button" data-testid="docs-open-shortcuts" onClick={() => props.onOpenShortcutsHelp?.()}>
        Open shortcuts
      </button>
    </div>
  ),
}));

vi.mock('../../src/perf-dev', async () => await import('../helpers/perfDevMock'));

import App from '../../src/App';

type Subscription<T> = (payload: T) => void;

type ElectronHandlers = {
  updateStatus?: Subscription<UpdateInfo>;
  metadataReadyBatch?: Subscription<ThumbReadyEvent[]>;
  thumbReadyBatch?: Subscription<ThumbReadyEvent[]>;
  duplicateProgress?: Subscription<DuplicateProgress>;
  menuAction?: Subscription<string>;
};

type ElectronApiMock = ReturnType<typeof createElectronApiMock>;

function getStoreApi() {
  return useStore as typeof useStore & {
    getInitialState: () => VideoStore;
    setState: (partial: Partial<VideoStore>, replace?: boolean) => void;
  };
}

function createElectronApiMock() {
  const handlers: ElectronHandlers = {};
  const api = {
    getConfig: vi.fn().mockResolvedValue(null),
    saveConfig: vi.fn().mockResolvedValue(true),
    saveCache: vi.fn().mockResolvedValue(true),
    saveCacheAtomic: vi.fn().mockResolvedValue(true),
    saveReviewState: vi.fn().mockResolvedValue(true),
    setMenuState: vi.fn(),
    getCommands: vi.fn().mockResolvedValue([]),
    setTaskbarProgress: vi.fn(),
    getPathForFile: vi.fn(),
    selectDirectory: vi.fn().mockResolvedValue(null),
    validateDroppedPath: vi.fn().mockResolvedValue({ valid: true, isDirectory: true }),
    cancelGeneration: vi.fn().mockResolvedValue(undefined),
    getProcessingPauseState: vi.fn().mockResolvedValue({ status: 'running' }),
    setProcessingPaused: vi.fn().mockResolvedValue({ status: 'running' }),
    onProcessingPauseState: vi.fn(() => vi.fn()),
    cancelDuplicateDetection: vi.fn().mockResolvedValue(undefined),
    resetLoadedDirectories: vi.fn().mockResolvedValue(undefined),
    unloadDirectory: vi.fn().mockResolvedValue(true),
    loadCachedFolder: vi.fn().mockResolvedValue({ videos: [] }),
    scanDirectory: vi.fn().mockResolvedValue([]),
    processMetadata: vi.fn().mockResolvedValue(true),
    generateThumbnails: vi.fn().mockResolvedValue(true),
    openInExplorer: vi.fn().mockResolvedValue(true),
    startFileDrag: vi.fn(),
    openVideo: vi.fn().mockResolvedValue(true),
    batchDelete: vi.fn().mockResolvedValue([]),
    permanentlyDelete: vi.fn().mockResolvedValue([]),
    findDuplicates: vi.fn().mockResolvedValue({ status: 'ok', groups: [], videos: [], stats: { groupCount: 0, duplicateVideoCount: 0, exactGroupCount: 0, similarityGroupCount: 0 } }),
    findPartialClips: vi.fn().mockResolvedValue({ status: 'ok', clips: [], stats: null }),
    loadDuplicateResults: vi.fn().mockResolvedValue({ status: 'none' }),
    chooseReportScope: vi.fn().mockResolvedValue('all'),
    exportReport: vi.fn().mockResolvedValue('saved'),
    installUpdate: vi.fn().mockResolvedValue(true),
    scheduleUpdateOnExit: vi.fn().mockResolvedValue(true),
    deferUpdate: vi.fn().mockResolvedValue(true),
    onUpdateStatus: vi.fn((callback: Subscription<UpdateInfo>) => {
      handlers.updateStatus = callback;
      return vi.fn();
    }),
    onScanProgress: vi.fn(() => vi.fn()),
    onThumbProgress: vi.fn(() => vi.fn()),
    onMetadataProgress: vi.fn(() => vi.fn()),
    onMetadataReadyBatch: vi.fn((callback: Subscription<ThumbReadyEvent[]>) => {
      handlers.metadataReadyBatch = callback;
      return vi.fn();
    }),
    onThumbReadyBatch: vi.fn((callback: Subscription<ThumbReadyEvent[]>) => {
      handlers.thumbReadyBatch = callback;
      return vi.fn();
    }),
    onAppNotification: vi.fn(() => vi.fn()),
    onDuplicateProgress: vi.fn((callback: Subscription<DuplicateProgress>) => {
      handlers.duplicateProgress = callback;
      return vi.fn();
    }),
    onMenuAction: vi.fn((callback: Subscription<string>) => {
      handlers.menuAction = callback;
      return vi.fn();
    }),
  };

  Object.assign(globalThis, {
    window: Object.assign(globalThis.window ?? {}, {
      electronAPI: api,
      confirm: vi.fn(() => true),
    }),
  });

  return {
    api,
    emitUpdateStatus(info: UpdateInfo) {
      act(() => {
        handlers.updateStatus?.(info);
      });
    },
    emitMetadataReadyBatch(batch: ThumbReadyEvent[]) {
      act(() => {
        handlers.metadataReadyBatch?.(batch);
      });
    },
    emitThumbReadyBatch(batch: ThumbReadyEvent[]) {
      act(() => {
        handlers.thumbReadyBatch?.(batch);
      });
    },
    emitDuplicateProgress(progress: DuplicateProgress) {
      act(() => {
        handlers.duplicateProgress?.(progress);
      });
    },
    async emitMenuAction(action: string) {
      await act(async () => {
        await handlers.menuAction?.(action);
      });
    },
  };
}

describe('App renderer behavior', () => {
  let electron: ElectronApiMock;

  beforeEach(() => {
    cleanup();
    vi.useRealTimers();
    resetPerfDevMock();
    vi.mocked(copyTextToClipboard).mockClear();
    electron = createElectronApiMock();
    const store = getStoreApi();
    store.setState(store.getInitialState(), true);
  });

  afterEach(() => {
    finishOutboundFileDrag();
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test('asks again later without scheduling installation when the app closes', async () => {
    render(<App />);

    electron.emitUpdateStatus({ status: 'ready', version: '2.1.0' });

    expect(await screen.findByText('VideoCull v2.1.0 is ready to install.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Update now' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Install on exit' })).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Ask me later' }));

    await waitFor(() => {
      expect(electron.api.deferUpdate).toHaveBeenCalledTimes(1);
      expect(electron.api.scheduleUpdateOnExit).not.toHaveBeenCalled();
      expect(screen.queryByText('VideoCull v2.1.0 is ready to install.')).toBeNull();
    });
  });

  test('schedules a downloaded update only after choosing install on exit', async () => {
    render(<App />);

    electron.emitUpdateStatus({ status: 'ready', version: '2.1.0' });
    await userEvent.click(await screen.findByRole('button', { name: 'Install on exit' }));

    await waitFor(() => {
      expect(electron.api.scheduleUpdateOnExit).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('VideoCull v2.1.0 is ready to install.')).toBeNull();
    });
    expect(await screen.findByText('Update scheduled')).toBeTruthy();
  });

  test('installs a downloaded update immediately after choosing update now', async () => {
    render(<App />);

    electron.emitUpdateStatus({ status: 'ready', version: '2.1.0' });
    await userEvent.click(await screen.findByRole('button', { name: 'Update now' }));

    expect(electron.api.installUpdate).toHaveBeenCalledTimes(1);
  });

  test('applies metadata-ready and thumb-ready batches to the rendered video state', async () => {
    getStoreApi().setState({
      directory: 'D:\\Media',
      videos: [makeVideo('a', { compatible: false })],
      filteredVideos: [makeVideo('a', { compatible: false })],
      stats: { total: 1, pending: 1, skipped: 0, keep: 0, delete: 0, totalSize: 100, deleteSize: 0 },
    });

    render(<App />);

    expect(screen.getByTestId('grid-state').textContent).toContain('thumbs:0|codec:none|compat:no');

    electron.emitMetadataReadyBatch([{
      videoId: 'a',
      containerFormat: 'mov,mp4,m4a,3gp,3g2,mj2',
      videoCodec: 'h264',
      width: 1920,
      height: 1080,
      fps: 30,
      durationSecs: 12,
    }]);
    electron.emitThumbReadyBatch([{
      videoId: 'a',
      thumbnails: ['thumb_2.jpg', 'thumb_1.jpg'],
    }]);

    await waitFor(() => {
      expect(screen.getByTestId('grid-state').textContent).toContain('thumbs:2|codec:h264|compat:yes');
    });
  });

  test('Review This Folder reviews only that folder and brings the earlier folder filter back afterwards', async () => {
    const earlier = { path: 'D:\\Media', includeSubfolders: true };
    getStoreApi().setState({
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos: [makeVideo('a', {}, 'D:\\Media\\Trips')],
      filteredVideos: [makeVideo('a', {}, 'D:\\Media\\Trips')],
      folderFilter: earlier,
    });
    render(<App />);

    fireEvent.click(screen.getByTestId('grid-review-folder'));
    expect(getStoreApi().getState().folderFilter).toEqual({ path: 'D:\\Media\\Trips', includeSubfolders: false });
    act(() => getStoreApi().getState().setReviewMode(false));
    await waitFor(() => expect(getStoreApi().getState().folderFilter).toEqual(earlier));
  });

  test.each([{ scope: null }, { scope: ['c', 'a', 'b'] }])('narrowing mounted Review with scope $scope replaces its list and keeps the open video', async ({ scope }) => {
    const videos = [
      makeVideo('c', {}, 'D:\\Media\\Clips'),
      makeVideo('a', {}, 'D:\\Media\\Trips'),
      makeVideo('b', {}, 'D:\\Media\\Trips'),
      makeVideo('decided', { status: 'keep' }, 'D:\\Media\\Trips'),
    ];
    electron.api.scanDirectory.mockResolvedValue(videos);
    getStoreApi().setState({
      directory: 'D:\\Media', directories: ['D:\\Media'], videos, filteredVideos: videos,
      statusFilter: 'pending',
    });
    render(<App />);
    await waitFor(() => expect(getStoreApi().getState().isScanning).toBe(false));
    act(() => {
      useStore.getState().setReviewScopeIds(scope);
      useStore.getState().setReviewIndex(2);
      useStore.getState().setReviewMode(true);
    });
    fireEvent.click(screen.getByRole('button', { name: 'b.mp4' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Review Only This Folder' }));

    expect(useStore.getState().reviewScopeIds).toEqual(['a', 'b']);
    expect(useStore.getState().reviewIndex).toBe(1);
    expect(useStore.getState().activeReviewVideoPath).toBe(videos[2].path);
    expect(useStore.getState().reviewMode).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'b.mp4' }));
    expect(screen.getByRole('menuitem', { name: 'Review Only This Folder' })).toBeTruthy();
  });

  test('opening another folder from Review This Folder does not carry the old folder filter into it', async () => {
    getStoreApi().setState({
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos: [makeVideo('a', {}, 'D:\\Media\\Trips')],
      filteredVideos: [makeVideo('a', {}, 'D:\\Media\\Trips')],
      folderFilter: { path: 'D:\\Media', includeSubfolders: true },
    });
    render(<App />);

    fireEvent.click(screen.getByTestId('grid-review-folder'));
    // Opening another folder ends Review and clears the filter.
    await act(async () => { await getStoreApi().getState().setDirectory('E:\\Other'); });
    await waitFor(() => expect(getStoreApi().getState().reviewMode).toBe(false));
    expect(getStoreApi().getState().folderFilter).toBeNull();
  });

  test.each([null, { path: 'D:\\Media', includeSubfolders: true }])('a palette folder filter survives leaving Review This Folder with previous filter %j', async (previous) => {
    Element.prototype.scrollIntoView = vi.fn();
    const videos = [makeVideo('a', {}, 'D:\\Media\\Trips'), makeVideo('b', {}, 'D:\\Media\\Clips')];
    electron.api.scanDirectory.mockResolvedValue(videos);
    getStoreApi().setState({
      directory: 'D:\\Media', directories: ['D:\\Media'], videos, filteredVideos: videos, folderFilter: previous,
    });
    render(<App />);
    await waitFor(() => expect(getStoreApi().getState().isScanning).toBe(false));
    fireEvent.click(screen.getByTestId('grid-review-folder'));
    await electron.emitMenuAction('go-to-folder');

    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: '/clip' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(getStoreApi().getState().reviewMode).toBe(false);
    expect(getStoreApi().getState().folderFilter).toEqual({ path: 'D:\\Media\\Clips', includeSubfolders: true });
    expect(getStoreApi().getState().filteredVideos.map((video) => video.id)).toEqual(['b']);
  });

  test.each([
    { isScanning: true, isGenerating: false, isFindingDuplicates: false, expected: false },
    { isScanning: true, isGenerating: true, isFindingDuplicates: false, expected: true },
    { isScanning: false, isGenerating: false, isFindingDuplicates: true, expected: true },
  ])('reports native menu pause availability for $isScanning/$isGenerating/$isFindingDuplicates', ({ expected, ...processing }) => {
    getStoreApi().setState(processing);
    render(<App />);
    expect(electron.api.setMenuState).toHaveBeenLastCalledWith(expect.objectContaining({ canPauseProcessing: expected }));
  });

  test('reflects duplicate-progress events in the sidebar state', async () => {
    getStoreApi().setState({
      directory: 'D:\\Media',
      videos: [makeVideo('a')],
      filteredVideos: [makeVideo('a')],
      isFindingDuplicates: true,
      stats: { total: 1, pending: 1, skipped: 0, keep: 0, delete: 0, totalSize: 100, deleteSize: 0 },
    });

    render(<App />);

    electron.emitDuplicateProgress({
      stage: 'Finding candidates',
      current: 4,
      total: 10,
      message: 'Comparing videos',
    });

    await waitFor(() => {
      expect(screen.getByTestId('sidebar-progress').textContent).toBe('Finding candidates:4/10');
    });
  });

  test('quick theme toggle applies and persists the next theme', async () => {
    getStoreApi().setState({ directory: 'D:\\Media' });
    render(<App />);

    await userEvent.click(screen.getByTestId('sidebar-toggle-theme'));

    await waitFor(() => {
      expect(useStore.getState().settings.theme).toBe('light');
      expect(document.documentElement.dataset.theme).toBe('light');
      expect(electron.api.saveConfig).toHaveBeenCalledWith(expect.objectContaining({ theme: 'light' }));
    });
  });

  test('configured theme shortcut toggles and persists the theme', async () => {
    getStoreApi().setState({
      settings: {
        ...useStore.getState().settings,
        keyToggleTheme: { key: 't', ctrl: false, shift: false, alt: true },
      },
    });
    render(<App />);

    fireEvent.keyDown(window, { key: 'T', altKey: true });

    await waitFor(() => {
      expect(useStore.getState().settings.theme).toBe('light');
      expect(document.documentElement.dataset.theme).toBe('light');
      expect(electron.api.saveConfig).toHaveBeenCalledWith(expect.objectContaining({ theme: 'light' }));
    });
  });

  test('opens documentation from the Help menu action', async () => {
    render(<App />);

    expect(screen.queryByTestId('documentation-modal')).toBeNull();
    await electron.emitMenuAction('open-documentation');
    expect(screen.getByTestId('documentation-modal')).toBeTruthy();
  });

  test('routes documentation actions into shortcuts help and the duplicate settings tab', async () => {
    render(<App />);

    await electron.emitMenuAction('open-documentation');
    await userEvent.click(screen.getByTestId('docs-open-shortcuts'));

    expect(screen.queryByTestId('documentation-modal')).toBeNull();
    expect(screen.getByTestId('shortcuts-help')).toBeTruthy();

    await electron.emitMenuAction('open-documentation');
    await userEvent.click(screen.getByTestId('docs-open-duplicates'));

    expect(screen.queryByTestId('documentation-modal')).toBeNull();
    expect(screen.getByTestId('settings-modal').textContent).toBe('duplicates');
  });

  test('pointer-clicked buttons do not retain focus and steal Enter or Space shortcuts afterward', async () => {
    getStoreApi().setState({
      directory: 'D:\\Media',
      videos: [makeVideo('a')],
      filteredVideos: [makeVideo('a')],
      stats: { total: 1, pending: 1, skipped: 0, keep: 0, delete: 0, totalSize: 100, deleteSize: 0 },
    });

    render(<App />);

    const button = screen.getByTestId('sidebar-find-duplicates');
    await userEvent.click(button);

    expect(document.activeElement).not.toBe(button);
  });

  test('opening shortcut help does not rebuild IPC progress subscriptions', async () => {
    render(<App />);

    expect(electron.api.onScanProgress).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: '?', shiftKey: true });

    expect(await screen.findByTestId('shortcuts-help')).toBeTruthy();
    expect(electron.api.onScanProgress).toHaveBeenCalledTimes(1);
  });

  test('switching the duplicate method saves it, runs again with it and can be undone', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const videos = [makeVideo('a'), makeVideo('b', { path: 'D:\\Media\\b.mp4' })];
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      videos,
      filteredVideos: videos,
      settings: { ...initialState.settings, duplicates: { ...initialState.settings.duplicates, comparisonMode: 'phash' } },
    }, true);
    const modeOfCall = (index: number) => (electron.api.findDuplicates.mock.calls[index][1] as { settings: { comparisonMode: string } }).settings.comparisonMode;

    render(<App />);
    await userEvent.click(screen.getByTestId('sidebar-find-duplicates'));
    await waitFor(() => expect(useStore.getState().lastDuplicateMethod).toBe('phash'));

    await userEvent.click(screen.getByTestId('sidebar-switch-duplicate-method'));
    expect(modeOfCall(1)).toBe('visual');
    expect(useStore.getState().settings.duplicates.comparisonMode).toBe('visual');
    expect(electron.api.saveConfig).toHaveBeenCalledWith(expect.objectContaining({
      duplicates: expect.objectContaining({ comparisonMode: 'visual' }),
    }));

    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(modeOfCall(2)).toBe('phash');
    expect(useStore.getState().settings.duplicates.comparisonMode).toBe('phash');
  });

  test('queues duplicate-method Undo instead of bypassing active thumbnail generation', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const videos = [makeVideo('a'), makeVideo('b', { path: 'D:\\Media\\b.mp4' })];
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      videos,
      filteredVideos: videos,
      lastDuplicateMethod: 'phash',
      settings: { ...initialState.settings, duplicates: { ...initialState.settings.duplicates, comparisonMode: 'phash' } },
    }, true);

    render(<App />);
    await userEvent.click(screen.getByTestId('sidebar-switch-duplicate-method'));
    expect(electron.api.findDuplicates).toHaveBeenCalledTimes(1);

    act(() => {
      store.setState({
        isGenerating: true,
        genProgress: { current: 1, total: 2, phase: 'thumbnails' },
      });
    });

    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(electron.api.findDuplicates).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('dialog')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Queue after' }));
    expect(store.getState().queuedActions).toMatchObject([{ kind: 'switch-duplicate-method', comparisonMode: 'phash' }]);

    act(() => {
      store.setState({ isGenerating: false });
    });
    await waitFor(() => expect(electron.api.findDuplicates).toHaveBeenCalledTimes(2));
    expect((electron.api.findDuplicates.mock.calls[1][1] as { settings: { comparisonMode: string } }).settings.comparisonMode).toBe('phash');
  });

  test('offers Queue after or Run now on duplicate-method Undo while verifying folders', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const videos = [makeVideo('a'), makeVideo('b', { path: 'D:\\Media\\b.mp4' })];
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      videos,
      filteredVideos: videos,
      lastDuplicateMethod: 'phash',
      settings: { ...initialState.settings, duplicates: { ...initialState.settings.duplicates, comparisonMode: 'phash' } },
    }, true);

    render(<App />);
    await userEvent.click(screen.getByTestId('sidebar-switch-duplicate-method'));
    await waitFor(() => expect(store.getState().isFindingDuplicates).toBe(false));

    act(() => {
      store.setState({ isVerifying: true });
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(electron.api.findDuplicates).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Run now' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Queue after' }));
    expect(store.getState().queuedActions).toMatchObject([{ kind: 'switch-duplicate-method', comparisonMode: 'phash', waitForVerify: true }]);
    expect(electron.api.findDuplicates).toHaveBeenCalledTimes(1);

    act(() => {
      store.setState({ isVerifying: false });
    });
    await waitFor(() => expect(electron.api.findDuplicates).toHaveBeenCalledTimes(2));
    expect((electron.api.findDuplicates.mock.calls[1][1] as { settings: { comparisonMode: string } }).settings.comparisonMode).toBe('phash');
  });

  test.each([
    { previous: 'phash', method: 'visual', otherLabel: 'pHash' },
    { previous: 'visual', method: 'phash', otherLabel: 'Visual Similarity' },
  ] as const)('records $method for automatic duplicate runs after $previous', async ({ previous, method, otherLabel }) => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const videos = ['a', 'b'].map((id) => makeVideo(id, {
      metadataVersion: 2,
      thumbnails: Array.from({ length: 6 }, (_, index) => `thumb_${index + 1}.jpg`),
    }));
    electron.api.scanDirectory.mockResolvedValue(videos);
    electron.api.findDuplicates.mockResolvedValue({
      status: 'ok', groups: [makeDuplicateGroup()], videos,
      stats: { groupCount: 1, duplicateVideoCount: 2, exactGroupCount: 0, similarityGroupCount: 1 },
    });
    store.setState({
      directory: 'D:\\Media', directories: ['D:\\Media'], videos, filteredVideos: videos,
      lastDuplicateMethod: previous,
      settings: {
        ...initialState.settings,
        duplicates: { ...initialState.settings.duplicates, enabled: true, runAfterScan: true, comparisonMode: method },
      },
    });

    render(<App />);

    await waitFor(() => expect(store.getState().lastDuplicateMethod).toBe(method));
    expect(electron.api.findDuplicates).toHaveBeenCalledWith(expect.any(Array), {
      settings: expect.objectContaining({ comparisonMode: method }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Duplicates' }));
    expect(screen.getByRole('menuitem', { name: `Find Again with ${otherLabel}` })).toBeTruthy();
  });

  test.each(['status', 'rating', 'folder'] as const)('Video menu targets only visible selections after a %s filter', async (filter) => {
    const store = getStoreApi();
    const visible = makeVideo('a', { rating: 5 }, 'D:\\Media\\Trips');
    const hidden = makeVideo('b', { status: 'keep' }, 'D:\\Media\\Clips');
    store.setState({ directory: 'D:\\Media' });
    store.getState().setVideos([visible, hidden]);
    store.getState().setGridSelectionIds(new Set(['a', 'b']));
    render(<App />);
    act(() => {
      if (filter === 'status') store.getState().setStatusFilter('pending');
      if (filter === 'rating') store.getState().setMinRatingFilter(5);
      if (filter === 'folder') store.getState().setFolderFilter({ path: 'D:\\Media\\Trips', includeSubfolders: false });
    });
    expect(store.getState().filteredVideos.map((video) => video.id)).toEqual(['a']);
    // The mocked grid leaves selection cleanup pending, as it can be during native menu dispatch.
    expect(Array.from(store.getState().gridSelectionIds)).toEqual(['a', 'b']);
    expect(electron.api.setMenuState).toHaveBeenLastCalledWith(expect.objectContaining({ activeVideoCount: 1 }));
    await electron.emitMenuAction('copy-path');
    await electron.emitMenuAction('reveal-video');
    await electron.emitMenuAction('play-external');
    expect(copyTextToClipboard).toHaveBeenCalledWith(visible.path);
    expect(electron.api.openInExplorer).toHaveBeenCalledWith(visible.path);
    expect(electron.api.openVideo).toHaveBeenCalledWith(visible.path);
    electron.api.generateThumbnails.mockImplementation(async (videos: Video[]) => {
      const ids = new Set(videos.map((video) => video.id));
      store.getState().setVideos(store.getState().videos.map((video) => ids.has(video.id)
        ? { ...video, thumbnails: Array(6).fill('thumb.jpg') } : video));
      return true;
    });
    await electron.emitMenuAction('regenerate-thumbnails');
    await waitFor(() => expect(store.getState().isGenerating).toBe(false));
    expect(electron.api.generateThumbnails).toHaveBeenCalledTimes(1);
    expect(electron.api.generateThumbnails.mock.calls[0][0].map((video: Video) => video.id)).toEqual(['a']);
  });

  test('Video menu does nothing when every selected grid video is hidden', async () => {
    const store = getStoreApi();
    store.setState({ directory: 'D:\\Media' });
    store.getState().setVideos([makeVideo('a', { status: 'keep' })]);
    store.getState().setGridSelectionIds(new Set(['a']));
    store.getState().setStatusFilter('pending');
    render(<App />);
    expect(electron.api.setMenuState).toHaveBeenLastCalledWith(expect.objectContaining({ activeVideoCount: 0 }));
    for (const action of ['copy-path', 'reveal-video', 'play-external', 'regenerate-thumbnails']) {
      await electron.emitMenuAction(action);
    }
    expect(copyTextToClipboard).not.toHaveBeenCalled();
    expect(electron.api.openInExplorer).not.toHaveBeenCalled();
    expect(electron.api.openVideo).not.toHaveBeenCalled();
    expect(electron.api.generateThumbnails).not.toHaveBeenCalled();
    expect(electron.api.saveCacheAtomic).not.toHaveBeenCalled();
  });

  test('Video menu ignores the hidden grid selection in duplicate view and restores it on return', async () => {
    const store = getStoreApi();
    const videos = [makeVideo('a'), makeVideo('b')];
    store.setState({ directory: 'D:\\Media' });
    store.getState().setVideos(videos);
    store.getState().setGridSelectionIds(new Set(['a']));
    render(<App />);
    expect(electron.api.setMenuState).toHaveBeenLastCalledWith(expect.objectContaining({ activeVideoCount: 1 }));
    act(() => store.getState().setDuplicateGroups([makeDuplicateGroup()]));
    expect(screen.queryByTestId('grid-state')).toBeNull();
    expect(electron.api.setMenuState).toHaveBeenLastCalledWith(expect.objectContaining({ activeVideoCount: 0 }));
    for (const action of ['copy-path', 'reveal-video', 'play-external', 'regenerate-thumbnails']) {
      await electron.emitMenuAction(action);
    }
    expect(copyTextToClipboard).not.toHaveBeenCalled();
    expect(electron.api.openInExplorer).not.toHaveBeenCalled();
    expect(electron.api.openVideo).not.toHaveBeenCalled();
    expect(electron.api.generateThumbnails).not.toHaveBeenCalled();
    expect(electron.api.saveCacheAtomic).not.toHaveBeenCalled();

    act(() => store.getState().enterReviewAndPlay('b', ['a', 'b']));
    expect(electron.api.setMenuState).toHaveBeenLastCalledWith(expect.objectContaining({ activeVideoCount: 1 }));
    await electron.emitMenuAction('copy-path');
    expect(copyTextToClipboard).toHaveBeenLastCalledWith(videos[1].path);
    act(() => store.getState().setReviewMode(false));
    expect(electron.api.setMenuState).toHaveBeenLastCalledWith(expect.objectContaining({ activeVideoCount: 0 }));
    act(() => store.getState().setDuplicateGroupsMode(false));
    expect(Array.from(store.getState().gridSelectionIds)).toEqual(['a']);
    expect(electron.api.setMenuState).toHaveBeenLastCalledWith(expect.objectContaining({ activeVideoCount: 1 }));
    await electron.emitMenuAction('copy-path');
    expect(copyTextToClipboard).toHaveBeenLastCalledWith(videos[0].path);
  });

  test('Video menu still targets the open Review video outside the grid filter', async () => {
    const store = getStoreApi();
    const video = makeVideo('a', { status: 'keep' });
    store.setState({ directory: 'D:\\Media' });
    store.getState().setVideos([video]);
    store.getState().setStatusFilter('pending');
    store.getState().enterReviewAndPlay('a', ['a']);
    render(<App />);
    expect(store.getState().filteredVideos).toEqual([]);
    expect(electron.api.setMenuState).toHaveBeenLastCalledWith(expect.objectContaining({ activeVideoCount: 1 }));
    await electron.emitMenuAction('copy-path');
    expect(copyTextToClipboard).toHaveBeenCalledWith(video.path);
  });

  test('asks to queue duplicate detection while metadata is updating and starts it once finished', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const videos = [makeVideo('a'), makeVideo('b', { path: 'D:\\Media\\b.mp4' })];
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      videos,
      filteredVideos: videos,
      isGenerating: true,
      genProgress: { current: 1, total: 2, phase: 'metadata' },
    }, true);

    render(<App />);

    await userEvent.click(screen.getByTestId('sidebar-find-duplicates'));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(store.getState().queuedActions).toHaveLength(0);

    await userEvent.click(screen.getByTestId('sidebar-find-duplicates'));
    await userEvent.click(await screen.findByRole('button', { name: 'Queue after' }));
    expect(await screen.findByText('Action queued')).toBeTruthy();
    expect(electron.api.findDuplicates).not.toHaveBeenCalled();

    act(() => {
      store.setState({ isGenerating: false });
    });
    await waitFor(() => expect(electron.api.findDuplicates).toHaveBeenCalledTimes(1));
  });

  test('asks to queue duplicate detection during thumbnail generation without running in parallel', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const videos = [makeVideo('a'), makeVideo('b', { path: 'D:\\Media\\b.mp4' })];
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      videos,
      filteredVideos: videos,
      isGenerating: true,
      genProgress: { current: 1, total: 2, phase: 'thumbnails' },
    }, true);

    render(<App />);

    await userEvent.click(screen.getByTestId('sidebar-find-duplicates'));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Queue after' }));
    expect(electron.api.findDuplicates).not.toHaveBeenCalled();

    act(() => {
      store.setState({ isGenerating: false });
    });
    await waitFor(() => expect(electron.api.findDuplicates).toHaveBeenCalledTimes(1));
  });

  test('runs queued partial clips automatically after duplicate detection finishes, even on error', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const videos = [makeVideo('a'), makeVideo('b', { path: 'D:\\Media\\b.mp4' })];
    let resolveDup!: (value: unknown) => void;
    electron.api.findDuplicates.mockImplementationOnce(() => new Promise((resolve) => {
      resolveDup = resolve;
    }));
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      videos,
      filteredVideos: videos,
      settings: {
        ...initialState.settings,
        duplicates: { ...initialState.settings.duplicates, partialClips: 'sound' },
      },
    }, true);

    render(<App />);

    await userEvent.click(screen.getByTestId('sidebar-find-duplicates'));
    await waitFor(() => expect(electron.api.findDuplicates).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByTestId('sidebar-find-partial-clips'));
    await userEvent.click(await screen.findByRole('button', { name: 'Queue after' }));
    expect(electron.api.findPartialClips).not.toHaveBeenCalled();

    await act(async () => {
      resolveDup({ status: 'error', error: 'Boom' });
    });
    await waitFor(() => expect(electron.api.findPartialClips).toHaveBeenCalledTimes(1));
  });

  test('clears queued actions when the running search is cancelled or the session closes', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const videos = [makeVideo('a'), makeVideo('b', { path: 'D:\\Media\\b.mp4' })];
    let resolveDup!: (value: unknown) => void;
    electron.api.findDuplicates.mockImplementationOnce(() => new Promise((resolve) => {
      resolveDup = resolve;
    }));
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      videos,
      filteredVideos: videos,
      settings: {
        ...initialState.settings,
        duplicates: { ...initialState.settings.duplicates, partialClips: 'sound' },
      },
    }, true);

    render(<App />);

    await userEvent.click(screen.getByTestId('sidebar-find-duplicates'));
    await waitFor(() => expect(electron.api.findDuplicates).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByTestId('sidebar-find-partial-clips'));
    await userEvent.click(await screen.findByRole('button', { name: 'Queue after' }));
    expect(store.getState().queuedActions).toHaveLength(1);

    await act(async () => {
      resolveDup({ status: 'cancelled' });
    });
    await waitFor(() => expect(store.getState().isFindingDuplicates).toBe(false));
    expect(store.getState().queuedActions).toHaveLength(0);
    expect(electron.api.findPartialClips).not.toHaveBeenCalled();

    // Closing the session also drops any queued items.
    store.setState({
      isGenerating: true,
      genProgress: { current: 1, total: 2, phase: 'thumbnails' },
    });
    await userEvent.click(screen.getByTestId('sidebar-find-partial-clips'));
    await userEvent.click(await screen.findByRole('button', { name: 'Queue after' }));
    expect(store.getState().queuedActions).toHaveLength(1);

    await userEvent.click(screen.getByTestId('sidebar-close-session'));
    expect(store.getState().queuedActions).toHaveLength(0);
  });

  test('runs small thumbnail regenerations immediately in parallel during duplicates, and offers queue or parallel for large selections', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const videos = Array.from({ length: 12 }, (_, idx) => makeVideo(`v${idx}`, { path: `D:\\Media\\v${idx}.mp4` }));
    let resolveDup!: (value: unknown) => void;
    electron.api.findDuplicates.mockImplementationOnce(() => new Promise((resolve) => {
      resolveDup = resolve;
    }));
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      videos,
      filteredVideos: videos,
    }, true);

    render(<App />);

    await userEvent.click(screen.getByTestId('sidebar-find-duplicates'));
    await waitFor(() => expect(electron.api.findDuplicates).toHaveBeenCalledTimes(1));

    // Small selection (2 <= 10) starts immediately in parallel with no confirmation dialog.
    await userEvent.click(screen.getByTestId('grid-regen-small'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(electron.api.generateThumbnails).toHaveBeenCalledTimes(1));

    // Large selection (12 > 10) asks whether to Queue after or Run now.
    await userEvent.click(screen.getByTestId('grid-regen-large'));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Run now' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Queue after' }));
    expect(electron.api.generateThumbnails).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveDup({ status: 'ok', groups: [], videos: [], stats: { groupCount: 0, duplicateVideoCount: 0, exactGroupCount: 0, similarityGroupCount: 0 } });
    });
    await waitFor(() => expect(electron.api.generateThumbnails).toHaveBeenCalledTimes(2));

    // During metadata/thumbnails generation, even a small regeneration only offers Queue after (no Run now).
    store.setState({
      isGenerating: true,
      genProgress: { current: 1, total: 12, phase: 'thumbnails' },
    });
    await userEvent.click(screen.getByTestId('grid-regen-small'));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run now' })).toBeNull();
  });

  test('offers Queue after or Run now while checking folders for changes, and keeps chained runs moving when Run now is chosen', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const videos = [makeVideo('a'), makeVideo('b', { path: 'D:\\Media\\b.mp4' })];
    let resolveDup!: (value: unknown) => void;
    electron.api.findDuplicates.mockImplementation(() => new Promise((resolve) => {
      resolveDup = resolve;
    }));
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      videos,
      filteredVideos: videos,
      isVerifying: true,
      settings: {
        ...initialState.settings,
        duplicates: { ...initialState.settings.duplicates, partialClips: 'sound' },
      },
    }, true);

    render(<App />);

    // 1. Queue after waits until isVerifying becomes false.
    await userEvent.click(screen.getByTestId('sidebar-find-duplicates'));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getByText(/using the cached list/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Queue after' }));
    expect(electron.api.findDuplicates).not.toHaveBeenCalled();

    act(() => {
      store.setState({ isVerifying: false });
    });
    await waitFor(() => expect(electron.api.findDuplicates).toHaveBeenCalledTimes(1));

    await act(async () => {
      resolveDup({ status: 'ok', groups: [], videos: [], stats: { groupCount: 0, duplicateVideoCount: 0, exactGroupCount: 0, similarityGroupCount: 0 } });
    });
    await waitFor(() => expect(store.getState().isFindingDuplicates).toBe(false));

    // 2. Run now starts immediately while isVerifying is true, and queueing Partial Clips after it
    // starts Partial Clips as soon as Find Duplicates finishes without waiting for isVerifying.
    act(() => {
      store.setState({ isVerifying: true });
    });
    await userEvent.click(screen.getByTestId('sidebar-find-duplicates'));
    await userEvent.click(await screen.findByRole('button', { name: 'Run now' }));
    await waitFor(() => expect(electron.api.findDuplicates).toHaveBeenCalledTimes(2));

    await userEvent.click(screen.getByTestId('sidebar-find-partial-clips'));
    await userEvent.click(await screen.findByRole('button', { name: 'Queue after' }));
    expect(electron.api.findPartialClips).not.toHaveBeenCalled();

    await act(async () => {
      resolveDup({ status: 'ok', groups: [], videos: [], stats: { groupCount: 0, duplicateVideoCount: 0, exactGroupCount: 0, similarityGroupCount: 0 } });
    });
    await waitFor(() => expect(electron.api.findPartialClips).toHaveBeenCalledTimes(1));
  });

  test('waits for folder check before starting a queued large thumbnail regeneration', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const videos = Array.from({ length: 12 }, (_, idx) => makeVideo(`v${idx}`, { path: `D:\\Media\\v${idx}.mp4` }));
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      videos,
      filteredVideos: videos,
      isVerifying: true,
    }, true);

    render(<App />);
    await userEvent.click(screen.getByTestId('grid-regen-large'));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Queue after' }));
    expect(electron.api.generateThumbnails).not.toHaveBeenCalled();

    act(() => {
      store.setState({ isVerifying: false });
    });
    await waitFor(() => expect(electron.api.generateThumbnails).toHaveBeenCalledTimes(1));
  });

  test('preserves queued actions when adding a folder and on a rescan', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const readyThumbs = Array.from({ length: 6 }, (_, idx) => `thumb_${idx + 1}.jpg`);
    const initialVideos = [
      makeVideo('a', { path: 'D:\\Media\\a.mp4', metadataVersion: 2, thumbnails: readyThumbs }),
      makeVideo('b', { path: 'D:\\Media\\b.mp4', metadataVersion: 2, thumbnails: readyThumbs }),
    ];
    const addedVideo = makeVideo('c', { path: 'E:\\Added\\c.mp4', metadataVersion: 2, thumbnails: readyThumbs });
    let finishAddedScan!: (videos: Video[]) => void;
    electron.api.scanDirectory.mockImplementation((dirPath: string) => (
      dirPath === 'E:\\Added'
        ? new Promise((resolve) => { finishAddedScan = resolve; })
        : Promise.resolve(initialVideos)
    ));
    electron.api.findDuplicates.mockImplementation(() => new Promise(() => {}));
    electron.api.getConfig.mockResolvedValue({ duplicates: { partialClips: 'sound' } });
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      settings: {
        ...initialState.settings,
        duplicates: { ...initialState.settings.duplicates, partialClips: 'sound' },
      },
    }, true);

    render(<App />);
    await waitFor(() => expect(store.getState().videos).toHaveLength(2));
    await waitFor(() => expect(store.getState().isScanning).toBe(false));

    await userEvent.click(screen.getByTestId('sidebar-find-duplicates'));
    await waitFor(() => expect(store.getState().isFindingDuplicates).toBe(true));

    await userEvent.click(screen.getByTestId('sidebar-find-partial-clips'));
    await userEvent.click(await screen.findByRole('button', { name: 'Queue after' }));
    expect(store.getState().queuedActions).toMatchObject([{ kind: 'find-partial-clips' }]);

    act(() => {
      store.getState().addDirectory('E:\\Added');
    });
    await waitFor(() => expect(store.getState().isScanning).toBe(true));
    expect(store.getState().queuedActions).toMatchObject([{ kind: 'find-partial-clips' }]);
    expect(electron.api.findPartialClips).not.toHaveBeenCalled();

    await act(async () => {
      finishAddedScan([addedVideo]);
    });
    await waitFor(() => expect(electron.api.findPartialClips).toHaveBeenCalledTimes(1));

    await userEvent.click(screen.getByTestId('sidebar-find-duplicates'));
    await waitFor(() => expect(store.getState().isFindingDuplicates).toBe(true));
    await userEvent.click(screen.getByTestId('sidebar-find-partial-clips'));
    await userEvent.click(await screen.findByRole('button', { name: 'Queue after' }));
    expect(store.getState().queuedActions).toHaveLength(1);

    electron.api.cancelDuplicateDetection.mockClear();
    await electron.emitMenuAction('rescan-directory');
    expect(store.getState().isScanning).toBe(false);
    expect(store.getState().videos).toHaveLength(3);
    expect(store.getState().queuedActions).toHaveLength(1);
    expect(electron.api.cancelDuplicateDetection).not.toHaveBeenCalled();
  });

  test('prunes removed videos from duplicate results instead of discarding the whole run', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const videos = [
      makeVideo('a', { path: 'D:\\Media\\a.mp4' }),
      makeVideo('b', { path: 'D:\\Media\\b.mp4' }),
      makeVideo('gone', { path: 'D:\\Media\\gone.mp4' }),
    ];
    let resolveDup!: (value: unknown) => void;
    electron.api.findDuplicates.mockImplementationOnce(() => new Promise((resolve) => {
      resolveDup = resolve;
    }));
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      videos,
      filteredVideos: videos,
    }, true);

    render(<App />);

    await userEvent.click(screen.getByTestId('sidebar-find-duplicates'));
    await waitFor(() => expect(electron.api.findDuplicates).toHaveBeenCalledTimes(1));

    // Simulate the background folder check removing 'gone' while Find Duplicates is running.
    act(() => {
      store.getState().setVideos(videos.slice(0, 2), { keepView: true });
    });

    await act(async () => {
      resolveDup({
        status: 'ok',
        settingsKey: 'k1',
        groups: [makeDuplicateGroup({ id: 'g1', videoIds: ['a', 'b', 'gone'], suggestedKeeperId: 'gone' })],
        videos: [
          { id: 'a', duplicateGroupId: 'g1', duplicateSimilarity: 98, duplicateMatchType: 'phash', duplicateSuggestedKeeper: false, duplicateExact: false, duplicateGroupSize: 3, duplicateMatchReason: '98% visual match' },
          { id: 'b', duplicateGroupId: 'g1', duplicateSimilarity: 98, duplicateMatchType: 'phash', duplicateSuggestedKeeper: false, duplicateExact: false, duplicateGroupSize: 3, duplicateMatchReason: '98% visual match' },
          { id: 'gone', duplicateGroupId: 'g1', duplicateSimilarity: 98, duplicateMatchType: 'phash', duplicateSuggestedKeeper: true, duplicateExact: false, duplicateGroupSize: 3, duplicateMatchReason: '98% visual match' },
        ],
        stats: { groupCount: 1, duplicateVideoCount: 3, exactGroupCount: 0, similarityGroupCount: 1 },
      });
    });

    await waitFor(() => expect(store.getState().duplicateGroups).toHaveLength(1));
    expect(store.getState().duplicateGroups[0].videoIds).toEqual(['a', 'b']);
  });

  test('restoreDuplicateResults does not overwrite a fresh 0-match duplicate or partial-clip run', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const videos = [makeVideo('a'), makeVideo('b', { path: 'D:\\Media\\b.mp4' })];
    electron.api.loadDuplicateResults.mockResolvedValue({
      status: 'ok',
      results: {
        version: 1,
        createdAt: 1,
        settingsKey: 'old',
        scope: 'all',
        videos: videos.map((v) => ({ id: v.id, sizeBytes: v.sizeBytes, date: v.date })),
        groups: [{ id: 'g-old', videoIds: ['a', 'b'], pairs: [], matchType: 'exact' }],
      },
    });
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos,
      filteredVideos: videos,
    }, true);

    act(() => {
      store.getState().applyDuplicateResult(
        { status: 'ok', settingsKey: 'fresh', groups: [], videos: [] },
        { videos, scope: 'all' },
      );
    });
    expect(await store.getState().restoreDuplicateResults()).toBe('skipped');
    expect(store.getState().duplicateGroups).toEqual([]);

    store.setState({ duplicateRun: null, partialClips: [] });
    expect(await store.getState().restoreDuplicateResults()).toBe('skipped');
    expect(store.getState().duplicateGroups).toEqual([]);
  });

  test('does not rescan loaded directories when only processing settings change', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
    }, true);

    render(<App />);

    await waitFor(() => {
      expect(electron.api.scanDirectory).toHaveBeenCalledTimes(1);
    });

    act(() => {
      store.getState().updateSettings({
        ...store.getState().settings,
        thumbsPerVideo: 4,
      });
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(electron.api.scanDirectory).toHaveBeenCalledTimes(1);
  });

  test('ignores delete-all menu action while a replacement scan is pending', async () => {
    const deleteVideo = makeVideo('a', { status: 'delete' });
    const store = getStoreApi();
    const initialState = store.getInitialState();
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      videos: [deleteVideo],
      filteredVideos: [deleteVideo],
      isScanning: true,
      stats: { total: 1, pending: 0, skipped: 0, keep: 0, delete: 1, totalSize: 100, deleteSize: 100 },
    }, true);

    render(<App />);

    await electron.emitMenuAction('delete-all');

    expect(window.confirm).not.toHaveBeenCalled();
    expect(electron.api.batchDelete).not.toHaveBeenCalled();
  });

  test('lists failed Recycle Bin paths before permanent deletion', async () => {
    const deleteVideo = makeVideo('locked', {
      path: 'D:\\Media\\private\\locked.mp4',
      status: 'delete',
    });
    const store = getStoreApi();
    const initialState = store.getInitialState();
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos: [deleteVideo],
      filteredVideos: [deleteVideo],
      stats: { total: 1, pending: 0, skipped: 0, keep: 0, delete: 1, totalSize: 100, deleteSize: 100 },
    }, true);
    electron.api.scanDirectory.mockResolvedValue([deleteVideo]);
    electron.api.loadCachedFolder.mockResolvedValue({ videos: [deleteVideo] });
    electron.api.batchDelete.mockResolvedValue([
      { path: deleteVideo.path, success: false, method: 'trash', reason: 'trash-unavailable' },
    ]);
    electron.api.permanentlyDelete.mockResolvedValue([
      { path: deleteVideo.path, success: true, method: 'permanent' },
    ]);

    render(<App />);
    await waitFor(() => expect(useStore.getState().isScanning).toBe(false));
    await electron.emitMenuAction('delete-all');

    expect(await screen.findByRole('dialog', { name: /delete marked videos/i })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /move 1 to recycle bin/i }));

    expect(await screen.findByRole('alertdialog', { name: 'Recycle Bin unavailable' })).toBeTruthy();
    expect(screen.getByText(deleteVideo.path)).toBeTruthy();
    expect(electron.api.permanentlyDelete).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Delete permanently' }));

    await waitFor(() => {
      expect(electron.api.permanentlyDelete).toHaveBeenCalledWith([deleteVideo.path]);
    });
  });

  test('shows a scan message while old videos are still visible', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    let finishScan!: (videos: unknown[]) => void;
    electron.api.scanDirectory.mockReturnValue(new Promise((resolve) => {
      finishScan = resolve;
    }));
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos: [makeVideo('old')],
      filteredVideos: [makeVideo('old')],
      stats: { total: 1, pending: 1, skipped: 0, keep: 0, delete: 0, totalSize: 100, deleteSize: 0 },
    }, true);

    render(<App />);

    expect(await screen.findByText(/scanning folders/i)).toBeTruthy();
    expect(screen.getByTestId('grid-state').textContent).toContain('thumbs:0');

    await act(async () => {
      finishScan([]);
    });
  });

  test('reports skipped folders from scan results', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    electron.api.scanDirectory.mockResolvedValue({
      videos: [makeVideo('a')],
      summary: {
        skippedDirectoryCount: 1,
        skippedDirectorySamples: [{ path: 'D:\\Media\\Offline', reason: 'EACCES' }],
      },
    });
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
    }, true);

    render(<App />);

    expect(await screen.findByText('Some folders were skipped')).toBeTruthy();
    expect(screen.getByText(/1 folder could not be scanned/i)).toBeTruthy();
  });

  test('opens from the cache, keeps a decision made during the check and applies what the walk found', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    let finishWalk: (videos: ReturnType<typeof makeVideo>[]) => void = () => {};
    electron.api.loadCachedFolder.mockResolvedValue({ videos: [makeVideo('kept'), makeVideo('gone')] });
    electron.api.scanDirectory.mockImplementation(() => new Promise((resolve) => { finishWalk = resolve; }));
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
    }, true);

    render(<App />);

    await waitFor(() => expect(store.getState().videos.map((video) => video.id)).toEqual(['kept', 'gone']));
    expect(store.getState().isVerifying).toBe(true);
    expect(store.getState().isScanning).toBe(false);
    act(() => store.getState().setVideoStatus('kept', 'keep'));

    await act(async () => finishWalk([makeVideo('kept'), makeVideo('new')]));

    await waitFor(() => expect(store.getState().videos.map((video) => video.id)).toEqual(['kept', 'new']));
    expect(store.getState().videos[0].status).toBe('keep');
    expect(store.getState().isVerifying).toBe(false);
    expect(await screen.findByText(/1 new or changed, 1 no longer there/)).toBeTruthy();
  });

  test('shows cached videos as offline without walking or probing when the root folder is unreachable', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    electron.api.loadCachedFolder.mockResolvedValue({
      videos: [makeVideo('away')],
      reachable: false,
    });
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
    }, true);

    render(<App />);

    expect(await screen.findByText('A folder is offline')).toBeTruthy();
    expect(screen.queryByText(/Checking .* for changes/)).toBeNull();
    expect(electron.api.scanDirectory).not.toHaveBeenCalled();
    expect(electron.api.processMetadata).not.toHaveBeenCalled();
    expect(store.getState().isVerifying).toBe(false);
    expect(store.getState().videos).toHaveLength(1);
    expect(store.getState().videos[0].offline).toBe(true);
  });

  test('keeps cached videos from an offline subfolder marked offline after the walk', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    store.getState().clearToasts();
    const ok = makeVideo('ok', {}, 'D:\\MediaSub');
    const away = makeVideo('away', {}, 'D:\\MediaSub\\Share');
    electron.api.loadCachedFolder.mockResolvedValue({
      videos: [ok, away],
      reachable: true,
    });
    electron.api.scanDirectory.mockResolvedValue({
      videos: [ok],
      offlineFolders: ['D:\\MediaSub\\Share'],
    });
    store.setState({
      ...initialState,
      directory: 'D:\\MediaSub',
      directories: ['D:\\MediaSub'],
    }, true);

    render(<App />);

    expect(await screen.findByText('A folder is offline')).toBeTruthy();
    expect(store.getState().isVerifying).toBe(false);
    expect(store.getState().videos.map((video) => [video.id, Boolean(video.offline)])).toEqual([
      ['ok', false],
      ['away', true],
    ]);
  });

  test('a walk that fails for another reason than an unreachable folder does not mark cached videos offline', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    electron.api.loadCachedFolder.mockResolvedValue({ videos: [makeVideo('cached')], reachable: true });
    electron.api.scanDirectory.mockRejectedValue(new Error('Cache worker stopped'));
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
    }, true);

    render(<App />);

    await waitFor(() => expect(electron.api.scanDirectory).toHaveBeenCalled());
    await waitFor(() => expect(store.getState().isVerifying).toBe(false));
    expect(store.getState().videos.some((video) => video.offline)).toBe(false);
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('could not be reached'), expect.anything());
    warn.mockRestore();
  });

  test('adding a folder opens its cached videos immediately alongside existing ones and merges walk changes', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    store.getState().clearToasts();
    const first = makeVideo('first', { status: 'keep' }, 'D:\\Media');
    const cachedAdded = makeVideo('added-cached', {}, 'E:\\Added');
    const walkedAdded = makeVideo('added-walk', {}, 'E:\\Added');
    let finishAddedWalk: (videos: ReturnType<typeof makeVideo>[]) => void = () => {};
    electron.api.loadCachedFolder.mockImplementation(async (dirPath: string) => ({
      videos: dirPath === 'E:\\Added' ? [cachedAdded] : [],
      reachable: true,
    }));
    electron.api.scanDirectory.mockImplementation((dirPath: string) => (
      dirPath === 'D:\\Media'
        ? Promise.resolve([first])
        : new Promise((resolve) => { finishAddedWalk = resolve; })
    ));
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
    }, true);

    render(<App />);
    await waitFor(() => expect(store.getState().videos.map((video) => video.id)).toEqual(['first']));

    act(() => store.getState().addDirectory('E:\\Added'));

    await waitFor(() => expect(store.getState().videos.map((video) => video.id)).toEqual(['first', 'added-cached']));
    expect(store.getState().isVerifying).toBe(true);
    expect(store.getState().videos[0].status).toBe('keep');

    await act(async () => finishAddedWalk([cachedAdded, walkedAdded]));

    await waitFor(() => expect(store.getState().videos.map((video) => video.id)).toEqual(['first', 'added-cached', 'added-walk']));
    expect(store.getState().isVerifying).toBe(false);
    expect(store.getState().videos[0].status).toBe('keep');
  });

  test('de-duplicates the same video returned by overlapping parent and child scans', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const video = makeVideo('shared', {
      path: 'D:\\Media\\Trips\\shared.mp4',
      metadataVersion: 2,
      thumbnails: Array.from({ length: 6 }, (_, index) => `thumb_${index + 1}.jpg`),
    });
    electron.api.scanDirectory
      .mockResolvedValueOnce([video])
      .mockResolvedValueOnce([{ ...video }]);
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      directories: ['D:\\Media', 'D:\\Media\\Trips'],
    }, true);

    render(<App />);

    await waitFor(() => {
      expect(electron.api.scanDirectory).toHaveBeenCalledTimes(2);
      expect(store.getState().videos).toHaveLength(1);
    });
    expect(store.getState().videos[0]?.path).toBe(video.path);
    expect(electron.api.processMetadata).not.toHaveBeenCalled();
    expect(electron.api.generateThumbnails).not.toHaveBeenCalled();
  });

  test('skips frame extraction for a video that could not be read and says so', async () => {
    const store = getStoreApi();
    const unreadable = makeVideo('broken', { metadataVersion: 2, metadataFailedAt: Date.now(), metadataFailureReason: 'Invalid media data' });
    const healthy = makeVideo('healthy', { metadataVersion: 2 });
    electron.api.scanDirectory.mockResolvedValue([unreadable, healthy]);
    store.setState({ ...store.getInitialState(), directory: 'D:\\Media', directories: ['D:\\Media'] }, true);

    render(<App />);

    expect(await screen.findByText('Some videos could not be read')).toBeTruthy();
    await waitFor(() => expect(electron.api.generateThumbnails).toHaveBeenCalledTimes(1));
    expect(electron.api.generateThumbnails.mock.calls[0][0].map((video: Video) => video.id)).toEqual(['healthy']);
  });

  test('tries thumbnails after an expired failure retry emits no metadata update', async () => {
    const store = getStoreApi();
    const expiredFailure = makeVideo('retry', {
      metadataVersion: 1,
      metadataFailedAt: 1,
      metadataFailureReason: 'Previous metadata probe failed',
    });
    electron.api.scanDirectory.mockResolvedValue([expiredFailure]);
    store.setState({ ...store.getInitialState(), directory: 'D:\\Media', directories: ['D:\\Media'] }, true);

    render(<App />);

    await waitFor(() => expect(electron.api.processMetadata).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(electron.api.generateThumbnails).toHaveBeenCalledTimes(1));
    expect(electron.api.generateThumbnails.mock.calls[0][0].map((video: Video) => video.id)).toEqual(['retry']);
    expect(screen.queryByText('Some videos could not be read')).toBeNull();
  });

  test('closes the loaded session before Electron cleanup finishes', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const video = makeVideo('a');
    let finishReset!: () => void;
    electron.api.resetLoadedDirectories.mockReturnValue(new Promise((resolve) => {
      finishReset = () => resolve(true);
    }));
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos: [video],
      filteredVideos: [video],
      stats: { total: 1, pending: 1, skipped: 0, keep: 0, delete: 0, totalSize: 100, deleteSize: 0 },
    }, true);

    render(<App />);

    await userEvent.click(screen.getByTestId('sidebar-close-session'));

    expect(screen.getByTestId('empty-state')).toBeTruthy();
    expect(store.getState().videos).toEqual([]);

    await act(async () => {
      finishReset();
    });
  });

  test('closing the session waits for pending decisions before resetting the cache', async () => {
    const video = makeVideo('a', { metadataVersion: 2, thumbnails: Array(6).fill('thumb.jpg') });
    getStoreApi().setState({ directory: 'D:\\Media', directories: ['D:\\Media'], videos: [video], filteredVideos: [video] });
    electron.api.scanDirectory.mockResolvedValue([video]);
    render(<App />);
    await waitFor(() => expect(getStoreApi().getState().isScanning).toBe(false));
    electron.api.resetLoadedDirectories.mockClear();
    electron.api.saveReviewState.mockResolvedValueOnce(false);
    await act(async () => { useStore.getState().setVideoStatus('a', 'keep'); });
    let finishSave!: (saved: boolean) => void;
    electron.api.saveReviewState.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finishSave = resolve; }));

    await userEvent.click(screen.getByTestId('sidebar-close-session'));
    try {
      expect(electron.api.resetLoadedDirectories).not.toHaveBeenCalled();
      expect(useStore.getState().directory).toBe('D:\\Media');
    } finally {
      await act(async () => { finishSave(true); });
    }
    await waitFor(() => expect(electron.api.resetLoadedDirectories).toHaveBeenCalledTimes(1));
    expect(useStore.getState().directory).toBeNull();
  });

  test('rejects dropped shortcuts and shows a user-facing error toast', async () => {
    electron.api.getPathForFile.mockReturnValue('C:\\Incoming\\shortcut.lnk');
    electron.api.validateDroppedPath.mockResolvedValue({ valid: false, isDirectory: false });

    render(<App />);

    const layout = document.querySelector('.app-layout');
    expect(layout).toBeTruthy();

    fireEvent.dragEnter(layout!, {
      dataTransfer: { files: [new File([''], 'shortcut.lnk')], types: ['Files'] },
    });
    expect(screen.getByText('Drop folder to open')).toBeTruthy();

    fireEvent.drop(layout!, {
      dataTransfer: { files: [new File([''], 'shortcut.lnk')], types: ['Files'] },
    });

    expect(await screen.findByText('Shortcuts are not supported. Please drop the actual folder.')).toBeTruthy();
  });

  test('offers to add a valid dropped folder to the current session and persists the addition', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const existingVideo = makeVideo('a', {
      metadataVersion: 2,
      thumbnails: Array.from({ length: 6 }, (_, index) => `existing_thumb_${index + 1}.jpg`),
    });
    const addedVideo = makeVideo('b', {
      path: 'E:\\Clips\\b.mp4',
      metadataVersion: 2,
      thumbnails: Array.from({ length: 6 }, (_, index) => `added_thumb_${index + 1}.jpg`),
    });
    electron.api.scanDirectory.mockImplementation(async (dirPath: string) => (
      dirPath === 'E:\\Clips' ? [addedVideo] : [existingVideo]
    ));
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos: [existingVideo],
      filteredVideos: [existingVideo],
      stats: { total: 1, pending: 1, skipped: 0, keep: 0, delete: 0, totalSize: 100, deleteSize: 0 },
    }, true);

    electron.api.getPathForFile.mockReturnValue('E:\\Clips');
    electron.api.validateDroppedPath.mockResolvedValue({ valid: true, isDirectory: true });

    render(<App />);

    await waitFor(() => {
      expect(electron.api.scanDirectory).toHaveBeenCalledTimes(1);
      expect(electron.api.scanDirectory).toHaveBeenLastCalledWith('D:\\Media', true);
    });

    const layout = document.querySelector('.app-layout');
    expect(layout).toBeTruthy();

    fireEvent.drop(layout!, {
      dataTransfer: { files: [new File([''], 'clips')], types: ['Files'] },
    });

    expect(await screen.findByRole('button', { name: 'Add to session' })).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Add to session' }));

    await waitFor(() => {
      expect(getStoreApi().getState().directories).toEqual(['D:\\Media', 'E:\\Clips']);
      expect(getStoreApi().getState().videos.map((video) => video.id).sort()).toEqual(['a', 'b']);
      expect(electron.api.scanDirectory).toHaveBeenCalledTimes(2);
      expect(electron.api.scanDirectory).toHaveBeenLastCalledWith('E:\\Clips', true);
      expect(electron.api.resetLoadedDirectories).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Folder added')).toBeTruthy();
      expect(electron.api.saveConfig).toHaveBeenCalled();
    });
  });

  test('explains when a dropped folder is already covered by a loaded parent folder', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos: [makeVideo('a')],
      filteredVideos: [makeVideo('a')],
      stats: { total: 1, pending: 1, skipped: 0, keep: 0, delete: 0, totalSize: 100, deleteSize: 0 },
    }, true);

    electron.api.getPathForFile.mockReturnValue('D:\\Media\\Trips');
    electron.api.validateDroppedPath.mockResolvedValue({ valid: true, isDirectory: true });

    render(<App />);

    const layout = document.querySelector('.app-layout');
    expect(layout).toBeTruthy();

    fireEvent.drop(layout!, {
      dataTransfer: { files: [new File([''], 'trips')], types: ['Files'] },
    });

    expect(await screen.findByRole('button', { name: 'Add to session' })).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Add to session' }));

    await waitFor(() => {
      expect(getStoreApi().getState().directories).toEqual(['D:\\Media']);
      expect(screen.getByText('Folder already covered')).toBeTruthy();
    });
  });


  test('exports the filtered report from the menu action and confirms success to the user', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    const videos = [makeVideo('a'), makeVideo('b', { path: 'D:\\Media\\b.mp4' })];
    const filteredVideos = [videos[1]!];
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos,
      filteredVideos,
      stats: { total: 2, pending: 2, skipped: 0, keep: 0, delete: 0, totalSize: 200, deleteSize: 0 },
    }, true);

    electron.api.chooseReportScope.mockResolvedValue('filtered');
    electron.api.exportReport.mockResolvedValue('saved');

    render(<App />);

    await electron.emitMenuAction('export-report');

    await waitFor(() => {
      expect(electron.api.exportReport).toHaveBeenCalledWith(filteredVideos, ['D:\\Media']);
      expect(screen.getByText('Report exported')).toBeTruthy();
      expect(screen.getByText('1 video included.')).toBeTruthy();
    });
  });

  test('toggles global mute through the App control and persists the setting', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    store.setState({
      ...initialState,
      reviewMode: true,
      settings: {
        ...initialState.settings,
        globalMute: false,
        features: {
          ...initialState.settings.features,
          globalMute: true,
        },
      },
    }, true);

    render(<App />);

    await userEvent.click(screen.getByRole('button', { name: 'Mute in-app playback' }));

    await waitFor(() => {
      expect(getStoreApi().getState().settings.globalMute).toBe(true);
      expect(electron.api.saveConfig).toHaveBeenCalled();
      expect(screen.getByText('Muted')).toBeTruthy();
    });
  });

  test('keeps the grid mounted while review mode is open so visible thumbnails do not reset on return', async () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      videos: [makeVideo('a')],
      filteredVideos: [makeVideo('a')],
      reviewMode: false,
      stats: { total: 1, pending: 1, skipped: 0, keep: 0, delete: 0, totalSize: 100, deleteSize: 0 },
    }, true);

    render(<App />);

    const gridBefore = screen.getByTestId('grid-state');
    const originalMountId = gridBefore.getAttribute('data-mount-id');
    expect(originalMountId).toBeTruthy();

    act(() => {
      store.setState({ reviewMode: true });
    });

    expect(screen.getByTestId('review-mode')).toBeTruthy();
    const gridWhileHidden = screen.getByTestId('grid-state');
    expect(gridWhileHidden.getAttribute('data-mount-id')).toBe(originalMountId);
    expect(gridWhileHidden.parentElement?.getAttribute('style')).toContain('display: flex');
    expect(gridWhileHidden.parentElement?.getAttribute('style')).toContain('visibility: hidden');
    expect(gridWhileHidden.parentElement?.getAttribute('aria-hidden')).toBe('true');

    act(() => {
      store.setState({ reviewMode: false });
    });

    const gridAfter = screen.getByTestId('grid-state');
    expect(gridAfter.getAttribute('data-mount-id')).toBe(originalMountId);
    expect(gridAfter.parentElement?.getAttribute('style')).toContain('display: flex');
    expect(gridAfter.parentElement?.getAttribute('style')).toContain('visibility: visible');
    expect(gridAfter.parentElement?.getAttribute('aria-hidden')).toBe('false');
  });

  test('Show Folder in Grid leaves duplicate review and mounts the grid with a pending folder jump', async () => {
    const store = getStoreApi();
    const videos = ['a', 'b'].map((id) => makeVideo(id, {}, 'D:\\Media\\Trips'));
    electron.api.scanDirectory.mockResolvedValue(videos);
    store.setState({ directory: 'D:\\Media', directories: ['D:\\Media'], videos, filteredVideos: videos });
    render(<App />);
    await waitFor(() => expect(store.getState().isScanning).toBe(false));
    act(() => {
      store.getState().setDuplicateGroups([makeDuplicateGroup()]);
      store.getState().enterReviewAndPlay('a', ['a', 'b']);
    });
    expect(screen.getByTestId('duplicate-groups')).toBeTruthy();
    expect(screen.getByTestId('review-mode')).toBeTruthy();
    expect(screen.queryByTestId('grid-state')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'a.mp4' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show Folder in Grid' }));

    expect(store.getState().reviewMode).toBe(false);
    expect(store.getState().duplicateGroupsMode).toBe(false);
    expect(store.getState().gridFolderJump?.folderPath).toBe('D:\\Media\\Trips');
    expect(screen.getByTestId('grid-state')).toBeTruthy();
    expect(screen.queryByTestId('review-mode')).toBeNull();
    expect(screen.queryByTestId('duplicate-groups')).toBeNull();
  });

  test('Show Folder in Grid clears a folder filter that hides the folder of the duplicate', async () => {
    const store = getStoreApi();
    const videos = [makeVideo('a', {}, 'D:\\Media\\Trips'), makeVideo('b', {}, 'D:\\Media\\Trips'), makeVideo('c', {}, 'D:\\Media\\Other')];
    electron.api.scanDirectory.mockResolvedValue(videos);
    store.setState({ directory: 'D:\\Media', directories: ['D:\\Media'], videos, filteredVideos: videos });
    render(<App />);
    await waitFor(() => expect(store.getState().isScanning).toBe(false));
    act(() => {
      store.getState().setFolderFilter({ path: 'D:\\Media\\Other', includeSubfolders: true });
      store.getState().setDuplicateGroups([makeDuplicateGroup()]);
      store.getState().enterReviewAndPlay('a', ['a', 'b']);
    });

    fireEvent.click(screen.getByRole('button', { name: 'a.mp4' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show Folder in Grid' }));

    expect(store.getState().folderFilter).toBeNull();
    expect(store.getState().gridFolderJump?.folderPath).toBe('D:\\Media\\Trips');
  });

  test('keeps duplicate results laid out while review mode is open so virtual scrolling survives', () => {
    const store = getStoreApi();
    const initialState = store.getInitialState();
    store.setState({
      ...initialState,
      directory: 'D:\\Media',
      videos: [makeVideo('a')],
      filteredVideos: [makeVideo('a')],
      duplicateGroupsMode: true,
      reviewMode: false,
      stats: { total: 1, pending: 1, skipped: 0, keep: 0, delete: 0, totalSize: 100, deleteSize: 0 },
    }, true);

    render(<App />);

    const duplicateViewBefore = screen.getByTestId('duplicate-groups');
    const originalMountId = duplicateViewBefore.getAttribute('data-mount-id');

    act(() => store.setState({ reviewMode: true }));

    const duplicateViewWhileHidden = screen.getByTestId('duplicate-groups');
    expect(duplicateViewWhileHidden.getAttribute('data-mount-id')).toBe(originalMountId);
    expect(duplicateViewWhileHidden.parentElement?.getAttribute('style')).toContain('display: flex');
    expect(duplicateViewWhileHidden.parentElement?.getAttribute('style')).toContain('visibility: hidden');
    expect(duplicateViewWhileHidden.parentElement?.getAttribute('aria-hidden')).toBe('true');

    act(() => store.setState({ reviewMode: false }));

    const duplicateViewAfter = screen.getByTestId('duplicate-groups');
    expect(duplicateViewAfter.getAttribute('data-mount-id')).toBe(originalMountId);
    expect(duplicateViewAfter.parentElement?.getAttribute('style')).toContain('visibility: visible');
    expect(duplicateViewAfter.parentElement?.getAttribute('aria-hidden')).toBe('false');
  });
});

describe('saved sessions', () => {
  let electron: ElectronApiMock;
  const A = 'D:\\Trips';
  const B = 'E:\\Clips';

  beforeEach(() => {
    cleanup();
    vi.useRealTimers();
    resetPerfDevMock();
    electron = createElectronApiMock();
    const store = getStoreApi();
    store.setState(store.getInitialState(), true);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test('the last session reopens at startup with its reachable folders and reports the rest', async () => {
    electron.api.getConfig.mockResolvedValue({ lastSession: { folders: [A, B], includeSubfolders: false }, reopenLastSession: true });
    electron.api.validateDroppedPath.mockImplementation(async (target: string) => ({ valid: target === A, isDirectory: target === A }));

    render(<App />);

    await waitFor(() => expect(electron.api.scanDirectory).toHaveBeenCalledWith(A, false));
    expect(useStore.getState().directories).toEqual([A]);
    expect(useStore.getState().settings.lastSession).toEqual({ folders: [A, B], includeSubfolders: false });
    expect(useStore.getState().toasts).toContainEqual(expect.objectContaining({ title: '1 folder not opened' }));
  });

  test('the last session does not reopen unless the setting is turned on', async () => {
    // Off by default.
    electron.api.getConfig.mockResolvedValue({ lastSession: { folders: [A], includeSubfolders: true } });

    render(<App />);

    await waitFor(() => expect(electron.api.getConfig).toHaveBeenCalled());
    await act(async () => {});
    expect(useStore.getState().directories).toEqual([]);
    expect(electron.api.scanDirectory).not.toHaveBeenCalled();
  });

  test('File > Open Recent restores every folder of the session and its subfolder choice', async () => {
    useStore.setState({
      settings: {
        ...useStore.getState().settings,
        recentSessions: [{ folders: [A, B], includeSubfolders: false, openedAt: 1 }],
      },
    });
    render(<App />);

    await electron.emitMenuAction(`open-recent:${A}|${B}`);

    await waitFor(() => {
      expect(electron.api.scanDirectory).toHaveBeenCalledWith(A, false);
      expect(electron.api.scanDirectory).toHaveBeenCalledWith(B, false);
    });
    expect(useStore.getState().directories).toEqual([A, B]);
    expect(useStore.getState().includeSubfolders).toBe(false);
  });

  test('File > Remove from Session drops the folder without scanning the folders that stay', async () => {
    electron.api.scanDirectory.mockImplementation(async (root: string) => [makeVideo(root === A ? 'a' : 'b', {}, root)]);
    render(<App />);
    await act(async () => {
      await useStore.getState().openSession({ folders: [A, B], includeSubfolders: true });
    });
    await waitFor(() => expect(useStore.getState().videos).toHaveLength(2));
    await waitFor(() => expect(useStore.getState().isGenerating).toBe(false));
    electron.api.scanDirectory.mockClear();
    electron.api.resetLoadedDirectories.mockClear();

    await electron.emitMenuAction(`remove-folder:${B}`);

    expect(electron.api.unloadDirectory).toHaveBeenCalledWith(B);
    expect(useStore.getState().videos.map((video) => video.id)).toEqual(['a']);
    expect(electron.api.scanDirectory).not.toHaveBeenCalled();
    expect(electron.api.resetLoadedDirectories).not.toHaveBeenCalled();
  });

  test('removing a folder while it is still being scanned does not bring its videos back', async () => {
    let finishScanOfB: (videos: unknown[]) => void = () => {};
    electron.api.scanDirectory.mockImplementation((root: string) => (root === A
      ? Promise.resolve([makeVideo('a', {}, A)])
      : new Promise((resolve) => { finishScanOfB = resolve; })));
    render(<App />);
    await act(async () => { await useStore.getState().setDirectory(A); });
    await waitFor(() => expect(useStore.getState().videos).toHaveLength(1));
    await waitFor(() => expect(useStore.getState().isGenerating).toBe(false));

    act(() => useStore.getState().addDirectory(B));
    await waitFor(() => expect(electron.api.scanDirectory).toHaveBeenCalledWith(B, true));
    await act(async () => { await useStore.getState().removeDirectory(B); });
    await act(async () => { finishScanOfB([makeVideo('b', {}, B)]); });

    await waitFor(() => expect(useStore.getState().isScanning).toBe(false));
    expect(useStore.getState().directories).toEqual([A]);
    expect(useStore.getState().videos.map((video) => video.id)).toEqual(['a']);
  });

  test('removing a folder while background verification is running supersedes the walk', async () => {
    let finishWalkOfB: (videos: unknown[]) => void = () => {};
    const videoA = makeVideo('a', {}, A);
    const videoB = makeVideo('b', {}, B);
    electron.api.loadCachedFolder.mockImplementation(async (dirPath: string) => ({
      videos: dirPath === B ? [videoB] : [videoA],
      reachable: true,
    }));
    electron.api.scanDirectory.mockImplementation((root: string) => (root === A
      ? Promise.resolve([videoA])
      : new Promise((resolve) => { finishWalkOfB = resolve; })));
    render(<App />);
    await act(async () => { await useStore.getState().setDirectory(A); });
    await waitFor(() => expect(useStore.getState().isVerifying).toBe(false));

    act(() => useStore.getState().addDirectory(B));
    await waitFor(() => expect(useStore.getState().isVerifying).toBe(true));

    await act(async () => { await useStore.getState().removeDirectory(B); });
    await act(async () => { finishWalkOfB([videoB]); });

    await waitFor(() => expect(useStore.getState().isVerifying).toBe(false));
    expect(useStore.getState().directories).toEqual([A]);
    expect(useStore.getState().videos.map((video) => video.id)).toEqual(['a']);
  });

  test('File > Open Recent ignores a session the app did not list', async () => {
    render(<App />);

    await electron.emitMenuAction(`open-recent:${A}`);

    expect(useStore.getState().directories).toEqual([]);
  });
});

describe("What's New window", () => {
  let electron: ElectronApiMock;

  beforeEach(() => {
    cleanup();
    vi.useRealTimers();
    resetPerfDevMock();
    electron = createElectronApiMock();
    const store = getStoreApi();
    store.setState(store.getInitialState(), true);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  test('stays hidden on a fresh install and persists lastSeenVersion', async () => {
    vi.stubGlobal('__APP_VERSION__', '2.7.0');
    electron.api.getConfig.mockResolvedValue(null);

    render(<App />);

    await waitFor(() => expect(electron.api.saveConfig).toHaveBeenCalledWith(expect.objectContaining({
      lastSeenVersion: '2.7.0',
    })));
    expect(screen.queryByRole('dialog', { name: "What's new in VideoCull" })).toBeNull();
  });

  test('opens once after updating from 2.7.0 to 2.8.0 and persists lastSeenVersion', async () => {
    vi.stubGlobal('__APP_VERSION__', '2.8.0');
    electron.api.getConfig.mockResolvedValue({
      recentSessions: [{ folders: ['D:\\Trips'], includeSubfolders: true, openedAt: 1 }],
      lastSeenVersion: '2.7.0',
    });

    render(<App />);

    await waitFor(() => expect(screen.getByRole('dialog', { name: "What's new in VideoCull" })).toBeTruthy());
    expect(screen.getByText('Version 2.8.0')).toBeTruthy();
    expect(electron.api.saveConfig).toHaveBeenCalledWith(expect.objectContaining({
      lastSeenVersion: '2.8.0',
    }));
  });

  test('opens once after updating from 2.6.0 to 2.8.0, shows both releases, and persists lastSeenVersion', async () => {
    const user = userEvent.setup();
    const totalAll = RELEASES.reduce((sum, r) => sum + r.highlights.length, 0);
    const total280 = RELEASES.find((r) => r.version === '2.8.0')!.highlights.length;
    vi.stubGlobal('__APP_VERSION__', '2.8.0');
    electron.api.getConfig.mockResolvedValue({
      recentSessions: [{ folders: ['D:\\Trips'], includeSubfolders: true, openedAt: 1 }],
      lastSeenVersion: '2.6.0',
    });

    render(<App />);

    await waitFor(() => expect(screen.getByRole('dialog', { name: "What's new in VideoCull" })).toBeTruthy());
    expect(screen.getByText('Version 2.8.0')).toBeTruthy();
    expect(screen.getByText(`1 / ${totalAll}`)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: `${total280 + 1}. New in 2.7.0` }));
    expect(screen.getByText('Version 2.7.0')).toBeTruthy();
    expect(electron.api.saveConfig).toHaveBeenCalledWith(expect.objectContaining({
      lastSeenVersion: '2.8.0',
    }));
  });

  test('opens once after updating from an older version and persists lastSeenVersion', async () => {
    vi.stubGlobal('__APP_VERSION__', '2.7.0');
    electron.api.getConfig.mockResolvedValue({
      recentSessions: [{ folders: ['D:\\Trips'], includeSubfolders: true, openedAt: 1 }],
      lastSeenVersion: '2.6.0',
    });

    render(<App />);

    await waitFor(() => expect(screen.getByRole('dialog', { name: "What's new in VideoCull" })).toBeTruthy());
    expect(electron.api.saveConfig).toHaveBeenCalledWith(expect.objectContaining({
      lastSeenVersion: '2.7.0',
    }));
  });

  test('waits for a running scan to finish before showing', async () => {
    vi.stubGlobal('__APP_VERSION__', '2.7.0');
    electron.api.getConfig.mockResolvedValue({ lastSeenVersion: '2.7.0' });
    render(<App />);
    await waitFor(() => expect(electron.api.getConfig).toHaveBeenCalled());

    act(() => { useStore.setState({ isScanning: true }); });
    await electron.emitMenuAction('show-whats-new');
    expect(screen.queryByRole('dialog', { name: "What's new in VideoCull" })).toBeNull();

    act(() => { useStore.setState({ isScanning: false }); });
    expect(screen.getByRole('dialog', { name: "What's new in VideoCull" })).toBeTruthy();
  });

  test('steps aside for Settings and returns when Settings closes', async () => {
    vi.stubGlobal('__APP_VERSION__', '2.7.0');
    electron.api.getConfig.mockResolvedValue({ lastSeenVersion: '2.7.0' });
    render(<App />);
    await waitFor(() => expect(electron.api.getConfig).toHaveBeenCalled());
    await electron.emitMenuAction('show-whats-new');

    fireEvent.click(screen.getByRole('button', { name: 'Duplicate settings' }));
    expect(screen.queryByRole('dialog', { name: "What's new in VideoCull" })).toBeNull();

    act(() => { useStore.getState().setIsSettingsModalOpen(false); });
    expect(screen.getByRole('dialog', { name: "What's new in VideoCull" })).toBeTruthy();
  });

  test('does not open at startup when lastSeenVersion matches the running version', async () => {
    vi.stubGlobal('__APP_VERSION__', '2.7.0');
    electron.api.getConfig.mockResolvedValue({
      recentSessions: [{ folders: ['D:\\Trips'], includeSubfolders: true, openedAt: 1 }],
      lastSeenVersion: '2.7.0',
    });

    render(<App />);

    await waitFor(() => expect(electron.api.getConfig).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole('dialog', { name: "What's new in VideoCull" })).toBeNull();
    // loadSettings saves migrated config once; App must not queue a second save when lastSeenVersion already matches.
    expect(electron.api.saveConfig).toHaveBeenCalledTimes(1);
  });

  test('Help > What\'s New opens the latest release when available and shows a notice before the release bump', async () => {
    vi.stubGlobal('__APP_VERSION__', '2.7.0');
    electron.api.getConfig.mockResolvedValue({ lastSeenVersion: '2.7.0' });
    render(<App />);
    await waitFor(() => expect(electron.api.getConfig).toHaveBeenCalled());

    await electron.emitMenuAction('show-whats-new');
    expect(screen.getByRole('dialog', { name: "What's new in VideoCull" })).toBeTruthy();

    cleanup();
    vi.stubGlobal('__APP_VERSION__', '2.6.0');
    electron = createElectronApiMock();
    electron.api.getConfig.mockResolvedValue({ lastSeenVersion: '2.6.0' });
    getStoreApi().setState(getStoreApi().getInitialState(), true);
    render(<App />);
    await waitFor(() => expect(electron.api.getConfig).toHaveBeenCalled());

    await electron.emitMenuAction('show-whats-new');
    expect(screen.queryByRole('dialog', { name: "What's new in VideoCull" })).toBeNull();
    expect(useStore.getState().toasts).toContainEqual(expect.objectContaining({ title: 'No highlights yet' }));
  });

  test('ignores self-drops from outbound file drags while still rejecting external non-folder drops', async () => {
    electron.api.getPathForFile.mockReturnValue('D:\\Media\\clip.mp4');
    electron.api.validateDroppedPath.mockResolvedValue({ valid: true, isDirectory: false });

    render(<App />);
    const layout = document.querySelector('.app-layout')!;
    expect(layout).toBeTruthy();

    expect(startVideoFileDrag(['D:\\Media\\clip.mp4'])).toBe(true);

    const dropEffectHolder = { dropEffect: 'copy' };
    fireEvent.dragEnter(layout, {
      dataTransfer: Object.assign(dropEffectHolder, { files: [new File([''], 'clip.mp4')], types: ['Files'] }),
    });
    expect(dropEffectHolder.dropEffect).toBe('none');
    expect(screen.queryByText('Drop folder to open')).toBeNull();

    fireEvent.drop(layout, {
      dataTransfer: { files: [new File([''], 'clip.mp4')], types: ['Files'] },
    });
    expect(electron.api.validateDroppedPath).not.toHaveBeenCalled();
    expect(screen.queryByText('Please drop a valid folder path. Files are not supported.')).toBeNull();

    // External file drop after the outbound drag clears still triggers validation and the error toast.
    fireEvent.drop(layout, {
      dataTransfer: { files: [new File([''], 'clip.mp4')], types: ['Files'] },
    });
    expect(await screen.findByText('Please drop a valid folder path. Files are not supported.')).toBeTruthy();
  });

  test('auto-collapses the sidebar when narrow and re-expands unless collapsed manually, while opening in Library Grid with folder pane closed', async () => {
    window.localStorage.removeItem('videocull:sidebar.collapsed');
    window.localStorage.setItem('videocull:folder-pane.open', '1');
    const store = getStoreApi();
    const video = makeVideo('nested-a', {}, 'D:\\Media\\Sub');
    electron.api.scanDirectory.mockResolvedValue([video]);
    store.setState({
      ...store.getInitialState(),
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos: [video],
      filteredVideos: [video],
      stats: { ...store.getState().stats, total: 1, pending: 1 },
    }, true);

    const originalDescriptor = Object.getOwnPropertyDescriptor(window, 'innerWidth');
    const setWidth = (width: number) => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
    };

    try {
      // 1. Opening folder pane at 1439px auto-collapses sidebar; closing folder pane re-expands it cleanly.
      setWidth(1439);
      const { unmount } = render(<App />);
      const toggle = screen.getByTestId('sidebar-toggle-folder-pane');
      expect(store.getState().duplicateGroupsMode).toBe(false);
      expect(store.getState().gridViewMode).toBe('grid');
      expect(toggle.getAttribute('data-collapsed')).toBe('false');
      expect(toggle.getAttribute('data-folder-open')).toBe('false');

      await userEvent.click(toggle);
      expect(toggle.getAttribute('data-folder-open')).toBe('true');
      expect(toggle.getAttribute('data-collapsed')).toBe('true');
      expect(window.localStorage.getItem('videocull:sidebar.collapsed')).not.toBe('1');

      await userEvent.click(toggle);
      expect(toggle.getAttribute('data-folder-open')).toBe('false');
      expect(toggle.getAttribute('data-collapsed')).toBe('false');
      unmount();

      // 2. Resizing narrow auto-collapses while folder pane is open, and resizing wide re-expands it.
      window.localStorage.removeItem('videocull:sidebar.collapsed');
      setWidth(1440);
      const { unmount: unmountWide } = render(<App />);
      const wideToggle = screen.getByTestId('sidebar-toggle-folder-pane');
      await userEvent.click(wideToggle);
      expect(wideToggle.getAttribute('data-folder-open')).toBe('true');
      expect(wideToggle.getAttribute('data-collapsed')).toBe('false');

      setWidth(1439);
      fireEvent(window, new Event('resize'));
      expect(wideToggle.getAttribute('data-collapsed')).toBe('true');

      setWidth(1440);
      fireEvent(window, new Event('resize'));
      expect(wideToggle.getAttribute('data-collapsed')).toBe('false');

      // 3. Manually expanding while auto-collapsed keeps sidebar expanded; manually collapsing keeps it collapsed.
      setWidth(1439);
      fireEvent(window, new Event('resize'));
      expect(wideToggle.getAttribute('data-collapsed')).toBe('true');

      const collapseToggle = screen.getByTestId('sidebar-toggle-collapsed');
      await userEvent.click(collapseToggle);
      expect(wideToggle.getAttribute('data-collapsed')).toBe('false');

      await userEvent.click(collapseToggle);
      expect(wideToggle.getAttribute('data-collapsed')).toBe('true');
      expect(window.localStorage.getItem('videocull:sidebar.collapsed')).toBe('1');

      await userEvent.click(wideToggle);
      expect(wideToggle.getAttribute('data-folder-open')).toBe('false');
      expect(wideToggle.getAttribute('data-collapsed')).toBe('true');

      setWidth(1440);
      fireEvent(window, new Event('resize'));
      expect(wideToggle.getAttribute('data-collapsed')).toBe('true');
      unmountWide();
    } finally {
      window.localStorage.removeItem('videocull:sidebar.collapsed');
      window.localStorage.removeItem('videocull:folder-pane.open');
      if (originalDescriptor) Object.defineProperty(window, 'innerWidth', originalDescriptor);
    }
  });
});
