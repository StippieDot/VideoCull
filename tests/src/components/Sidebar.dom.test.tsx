// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { vi } from 'vitest';
import Sidebar from '../../../src/components/Sidebar';
import useStore from '../../../src/store';
import { resetPerfDevMock } from '../../helpers/perfDevMock';
import { makeDuplicateGroup, makeVideo } from '../../helpers/videoFactory';

vi.mock('../../../src/perf-dev', async () => await import('../../helpers/perfDevMock'));

vi.mock('../../../src/components/ContextMenu', () => ({
  default: ({
    items,
  }: {
    items: Array<{ key?: string; label?: string; onSelect?: () => void; type?: string }>;
  }) => (
    <div data-testid="context-menu">
      {items
        .filter((item) => item.type !== 'separator' && item.label)
        .map((item) => (
          <button key={item.key ?? item.label} type="button" onClick={item.onSelect}>
            {item.label}
          </button>
        ))}
    </div>
  ),
  copyTextToClipboard: vi.fn().mockResolvedValue(undefined),
}));

function installElectronApiMock() {
  const electronAPI = {
    selectDirectory: vi.fn().mockResolvedValue(null),
    validateDroppedPath: vi.fn().mockResolvedValue({ valid: true, isDirectory: true }),
    openInExplorer: vi.fn().mockResolvedValue(true),
    saveConfig: vi.fn().mockResolvedValue(true),
    getProcessingPauseState: vi.fn().mockResolvedValue({ status: 'running' }),
    setProcessingPaused: vi.fn().mockResolvedValue({ status: 'running' }),
    onProcessingPauseState: vi.fn(() => vi.fn()),
  };
  Object.assign(window, { electronAPI });
  return electronAPI;
}

function getStoreApi() {
  return useStore as typeof useStore & {
    getInitialState: () => ReturnType<typeof useStore.getState>;
  };
}

function renderSidebar(props: Partial<ComponentProps<typeof Sidebar>> = {}) {
  return render(
    <Sidebar
      onRescan={vi.fn()}
      onDirectoryPicked={vi.fn()}
      onNotify={vi.fn()}
      onOpenSettings={vi.fn()}
      onCloseSession={vi.fn()}
      onFindDuplicates={vi.fn()}
      onSwitchDuplicateMethod={vi.fn()}
      onCheckNearMisses={vi.fn()}
      onFindPartialClips={vi.fn()}
      onOpenDuplicateSettings={vi.fn()}
      onMarkShortVideos={vi.fn()}
      onOpenDocumentation={vi.fn()}
      onRequestPermanentDelete={vi.fn().mockResolvedValue(false)}
      globalMute={false}
      globalMuteEnabled={false}
      globalMuteLabel="M"
      onToggleGlobalMute={vi.fn()}
      theme="dark"
      onToggleTheme={vi.fn()}
      {...props}
    />,
  );
}

describe('Sidebar recent folder behavior', () => {
  beforeEach(() => {
    installElectronApiMock();
    resetPerfDevMock();
    const store = getStoreApi();
    store.setState(store.getInitialState(), true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('offers marking short videos from the Duration filter', async () => {
    const onMarkShortVideos = vi.fn();
    const video = makeVideo('a', { durationSecs: 4 });
    useStore.setState({ directory: 'D:\\Media', directories: ['D:\\Media'] });
    useStore.getState().setVideos([video]);
    renderSidebar({ onMarkShortVideos });

    await userEvent.click(screen.getByRole('button', { name: 'Mark short videos for deletion' }));

    expect(onMarkShortVideos).toHaveBeenCalledTimes(1);
  });

  test('offers a quick theme toggle in the header', async () => {
    const onToggleTheme = vi.fn();
    renderSidebar({ theme: 'dark', onToggleTheme });

    const toggle = screen.getByRole('button', { name: /switch to light mode/i });
    await userEvent.click(toggle);

    expect(onToggleTheme).toHaveBeenCalledTimes(1);
  });

  test('opens a valid recent session through the recent-session panel with its subfolder choice', async () => {
    const electronAPI = installElectronApiMock();
    electronAPI.validateDroppedPath.mockResolvedValue({ valid: true, isDirectory: true });
    const currentDir = 'D:\\Media\\Current';
    const recentDir = 'D:\\Media\\Trips';
    useStore.setState({
      directory: currentDir,
      directories: [currentDir],
      settings: {
        ...useStore.getState().settings,
        recentSessions: [
          { folders: [currentDir], includeSubfolders: true, openedAt: Date.now() - 60_000 },
          { folders: [recentDir], includeSubfolders: false, openedAt: Date.now() - 120_000 },
        ],
      },
    });

    renderSidebar();

    await userEvent.click(screen.getByRole('button', { name: /recent folders/i }));
    const [recentOpenButton] = screen.getAllByRole('button', { name: /Media \/ Trips/i });
    await userEvent.click(recentOpenButton);

    await waitFor(() => {
      expect(electronAPI.validateDroppedPath).toHaveBeenCalledWith(recentDir);
      expect(useStore.getState().directories).toEqual([recentDir]);
    });
    expect(useStore.getState().includeSubfolders).toBe(false);

    expect(screen.queryByRole('button', { name: /clear all recent folders/i })).toBeNull();
  });

  test('the folder switcher names the folder and holds the session actions', async () => {
    installElectronApiMock();
    const onRescan = vi.fn();
    const onCloseSession = vi.fn();
    useStore.setState({ directory: 'D:\\Media\\Current', directories: ['D:\\Media\\Current', 'E:\\Clips'] });
    renderSidebar({ onRescan, onCloseSession });

    const switcher = screen.getByRole('button', { name: 'Current + 1 more' });
    await userEvent.click(switcher);
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Open Another Folder...Ctrl+O', 'Add Folder to Session...', 'Remove from Session', 'RescanF5', 'Close Session',
    ]);
    // Remove from Session lists every loaded folder to the right.
    fireEvent.mouseEnter(screen.getByRole('menuitem', { name: 'Remove from Session' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'E:\\Clips' }));
    expect(useStore.getState().directories).toEqual(['D:\\Media\\Current']);
    await userEvent.click(switcher);
    // With one folder left it is closed with Close Session instead.
    expect(screen.getByRole('menuitem', { name: 'Remove from Session' }).hasAttribute('disabled')).toBe(true);
    await userEvent.click(screen.getByRole('menuitem', { name: /Rescan/ }));
    expect(onRescan).toHaveBeenCalledTimes(1);
    await userEvent.click(switcher);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Close Session' }));
    expect(onCloseSession).toHaveBeenCalledTimes(1);
  });

  test('reveals a recent folder through the sidebar context menu', async () => {
    const electronAPI = installElectronApiMock();
    const currentDir = 'D:\\Media\\Current';
    const recentDir = 'D:\\Media\\Trips';
    useStore.setState({
      directory: currentDir,
      directories: [currentDir],
      settings: {
        ...useStore.getState().settings,
        recentSessions: [
          { folders: [currentDir], includeSubfolders: true, openedAt: Date.now() - 60_000 },
          { folders: [recentDir], includeSubfolders: false, openedAt: Date.now() - 120_000 },
        ],
      },
    });

    renderSidebar();

    await userEvent.click(screen.getByRole('button', { name: /recent folders/i }));
    const [recentOpenButton] = screen.getAllByRole('button', { name: /Media \/ Trips/i });
    fireEvent.contextMenu(recentOpenButton);

    await userEvent.click(await screen.findByRole('button', { name: 'Reveal in Explorer' }));

    await waitFor(() => {
      expect(electronAPI.openInExplorer).toHaveBeenCalledWith(recentDir);
    });
  });

  test('keeps unavailable recent folders listed in case a drive is offline', async () => {
    const electronAPI = installElectronApiMock();
    const onNotify = vi.fn();
    const currentDir = 'D:\\Media\\Current';
    const recentDir = 'D:\\Media\\Trips';
    useStore.setState({
      directory: currentDir,
      directories: [currentDir],
      settings: {
        ...useStore.getState().settings,
        recentSessions: [
          { folders: [currentDir], includeSubfolders: true, openedAt: Date.now() - 60_000 },
          { folders: [recentDir], includeSubfolders: false, openedAt: Date.now() - 120_000 },
        ],
      },
    });
    electronAPI.validateDroppedPath.mockResolvedValue({ valid: false, isDirectory: false });

    renderSidebar({ onNotify });

    await userEvent.click(screen.getByRole('button', { name: /recent folders/i }));
    const [recentOpenButton] = screen.getAllByRole('button', { name: /Media \/ Trips/i });
    await userEvent.click(recentOpenButton);

    await waitFor(() => {
      expect(useStore.getState().settings.recentSessions).toHaveLength(2);
      expect(screen.getByText('Unavailable')).toBeTruthy();
    });
    expect(useStore.getState().toasts).toEqual([expect.objectContaining({
      title: 'Folder unavailable',
      kind: 'warning',
    })]);
  });

  test('shows a back-to-grid escape hatch when duplicate mode is active but duplicates are disabled', async () => {
    useStore.setState({
      duplicateGroupsMode: true,
      settings: {
        ...useStore.getState().settings,
        duplicates: {
          ...useStore.getState().settings.duplicates,
          enabled: false,
        },
      },
      stats: {
        total: 2,
        pending: 2,
        keep: 0,
        skipped: 0,
        delete: 0,
        totalSize: 2048,
        deleteSize: 0,
      },
    });

    renderSidebar();

    expect(screen.getByRole('button', { name: /back to grid/i })).toBeTruthy();
    expect(screen.getByText(/duplicate detection is disabled/i)).toBeTruthy();
  });

  test('applies the keep status filter from the status buttons', async () => {
    const keepVideo = makeVideo('keep-1', { status: 'keep' });
    const deleteVideo = makeVideo('delete-1', { status: 'delete' });
    useStore.setState({
      videos: [keepVideo, deleteVideo],
      stats: {
        total: 4,
        pending: 1,
        keep: 2,
        skipped: 0,
        delete: 1,
        totalSize: 4096,
        deleteSize: 2048,
      },
      statusFilter: 'all',
      filteredVideos: [keepVideo, deleteVideo],
    });

    renderSidebar();

    const keepButton = screen.getByRole('button', { name: /2Keep/i });
    await userEvent.click(keepButton);

    expect(useStore.getState().statusFilter).toBe('keep');
    expect(keepButton.getAttribute('aria-pressed')).toBe('true');
  });

  test('shows how much of the library has been reviewed', () => {
    useStore.setState({
      stats: { total: 8, pending: 6, keep: 1, skipped: 0, delete: 1, totalSize: 4096, deleteSize: 1024 ** 3 },
    });

    renderSidebar();

    expect(screen.getByText('25% reviewed')).toBeTruthy();
  });

  test('shows the folder filter as a chip that clears it', async () => {
    const video = makeVideo('a', {}, 'D:\\Media\\Trips');
    useStore.setState({
      directory: 'D:\Media',
      directories: ['D:\Media'],
      videos: [video],
      filteredVideos: [video],
      stats: { ...useStore.getState().stats, total: 1, pending: 1 },
      folderFilter: { path: 'D:\\Media\\Trips', includeSubfolders: false },
    });
    renderSidebar();
    const chip = screen.getByRole('button', { name: 'Clear folder filter: D:\\Media\\Trips' });
    expect(chip.textContent).toBe('Media / Trips (only)');
    await userEvent.click(chip);
    expect(useStore.getState().folderFilter).toBeNull();
  });

  test('in duplicate groups it offers to run again with the other method', async () => {
    const onSwitchDuplicateMethod = vi.fn();
    const videos = [makeVideo('a'), makeVideo('b')];
    useStore.setState({
      directory: 'D:\Media',
      directories: ['D:\Media'],
      videos,
      filteredVideos: videos,
      stats: { ...useStore.getState().stats, total: 2, pending: 2 },
      duplicateGroups: [makeDuplicateGroup({ videoIds: ['a', 'b'] })],
      duplicateGroupsMode: true,
      lastDuplicateMethod: 'visual',
    });
    renderSidebar({ onSwitchDuplicateMethod });
    await userEvent.click(screen.getByRole('button', { name: 'Run Again with pHash' }));
    expect(onSwitchDuplicateMethod).toHaveBeenCalledTimes(1);
  });

  test('while partial clips are searched, Run Again stays enabled to queue and queued actions show their queued state', async () => {
    const onFindDuplicates = vi.fn();
    const videos = [makeVideo('a'), makeVideo('b')];
    useStore.setState({
      directory: 'D:\Media',
      directories: ['D:\Media'],
      videos,
      filteredVideos: videos,
      stats: { ...useStore.getState().stats, total: 2, pending: 2 },
      settings: { ...useStore.getState().settings, duplicates: { ...useStore.getState().settings.duplicates, partialClips: 'sound' } },
      duplicateGroups: [makeDuplicateGroup({ videoIds: ['a', 'b'] })],
      duplicateGroupsMode: true,
      isFindingDuplicates: true,
      duplicateProgress: { stage: 'Reading sound', current: 1, total: 2 } as never,
      queuedActions: [{ id: 'q-1', kind: 'find-duplicates' }],
    });
    renderSidebar({ onFindDuplicates });
    expect(screen.getAllByText('Finding partial clips...')).toHaveLength(1);
    const runAgain = screen.getByRole('button', { name: 'Queued: Run Again' }) as HTMLButtonElement;
    expect(runAgain.disabled).toBe(false);
    await userEvent.click(runAgain);
    expect(onFindDuplicates).toHaveBeenCalledTimes(1);
  });

  test('unchecked near misses are named, with the action that checks them', async () => {
    const onCheckNearMisses = vi.fn();
    const videos = [makeVideo('a'), makeVideo('b')];
    const verification = { candidates: 4, accepted: 1, rejected: 0, unverifiable: 0, pending: 3, unlisted: 0, complete: false, manyNearMisses: false };
    useStore.setState({
      directory: 'D:\Media',
      directories: ['D:\Media'],
      videos,
      filteredVideos: videos,
      stats: { ...useStore.getState().stats, total: 2, pending: 2 },
      duplicateGroups: [makeDuplicateGroup({ videoIds: ['a', 'b'] })],
      duplicateGroupsMode: true,
      duplicateRun: { createdAt: 1, settingsKey: 'k', scope: 'all', videos: [], restored: false, addedSince: 0, verification },
    });
    const { rerender } = renderSidebar({ onCheckNearMisses });
    expect(screen.getByText('3 near misses not yet checked')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Check remaining near misses' }));
    expect(onCheckNearMisses).toHaveBeenCalledTimes(1);

    act(() => {
      useStore.setState({ queuedActions: [{ id: 'q-near', kind: 'find-duplicates', checkAllNearMisses: true }] });
    });
    expect(screen.getByRole('button', { name: 'Queued: Check remaining near misses' })).toBeTruthy();

    act(() => {
      useStore.setState({
        queuedActions: [],
        duplicateRun: { ...useStore.getState().duplicateRun!, verification: { ...verification, pending: 0, complete: true } },
      });
    });
    rerender(<></>);
    renderSidebar();
    expect(screen.queryByText(/not yet checked/)).toBeNull();
  });

  test('near misses beyond the list a run keeps are named without an action that cannot reach them', () => {
    const videos = [makeVideo('a'), makeVideo('b')];
    const verification = { candidates: 50_004, accepted: 0, rejected: 50_000, unverifiable: 0, pending: 0, unlisted: 4, complete: false, manyNearMisses: true };
    useStore.setState({
      directory: 'D:\Media',
      directories: ['D:\Media'],
      videos,
      filteredVideos: videos,
      stats: { ...useStore.getState().stats, total: 2, pending: 2 },
      duplicateGroups: [makeDuplicateGroup({ videoIds: ['a', 'b'] })],
      duplicateGroupsMode: true,
      duplicateRun: { createdAt: 1, settingsKey: 'k', scope: 'all', videos: [], restored: false, addedSince: 0, verification },
    });
    renderSidebar();
    expect(screen.getByText(/4 weaker near misses are beyond what one run checks/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Check remaining near misses' })).toBeNull();
  });

  test('Find Partial Clips is offered only when the setting is on, and its list opens from the sidebar', async () => {
    const onFindPartialClips = vi.fn();
    const videos = [makeVideo('a'), makeVideo('b')];
    useStore.setState({
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos,
      filteredVideos: videos,
      stats: { ...useStore.getState().stats, total: 2, pending: 2 },
    });
    const { unmount } = renderSidebar({ onFindPartialClips });
    expect(screen.queryByRole('button', { name: 'Find Partial Clips' })).toBeNull();
    unmount();

    useStore.setState({
      settings: { ...useStore.getState().settings, duplicates: { ...useStore.getState().settings.duplicates, partialClips: 'sound' } },
    });
    const second = renderSidebar({ onFindPartialClips });
    await userEvent.click(screen.getByRole('button', { name: 'Find Partial Clips' }));
    expect(onFindPartialClips).toHaveBeenCalledTimes(1);
    second.unmount();

    // Once a list exists, the search is offered in the duplicate view, not in the grid.
    useStore.setState({ partialClips: [] });
    renderSidebar({ onFindPartialClips });
    expect(screen.queryByRole('button', { name: 'Find Partial Clips' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Partial Clips (0)' }));
    expect(useStore.getState()).toMatchObject({ partialClipsMode: true, duplicateGroupsMode: true });
    // The similarity filter is for groups; partial clips sort by their own fields.
    expect(screen.getByRole('button', { name: /Partial clips/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Minimum similarity')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Run Again' })).toBeNull();
    // The kind pills start off, which shows every entry; a pill limits the list to its kind.
    const sameSound = screen.getByRole('button', { name: /^Same sound/ });
    expect(sameSound.getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(sameSound);
    expect(useStore.getState().partialClipKinds.sameSound).toBe(true);
    await userEvent.selectOptions(screen.getByRole('combobox'), 'similarity');
    expect(useStore.getState().partialClipSortBy).toBe('similarity');
    await userEvent.click(screen.getByRole('button', { name: 'Reset duplicate filters' }));
    expect(useStore.getState().partialClipSortBy).toBe('sharedLength');
    // The switch goes back to the groups, and leaving for the grid leaves the list too.
    await userEvent.click(screen.getByRole('button', { name: /^Duplicates/ }));
    expect(useStore.getState().partialClipsMode).toBe(false);
    expect(screen.getByText('Minimum similarity')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /Partial clips/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Back to Grid' }));
    expect(useStore.getState()).toMatchObject({ partialClipsMode: false, duplicateGroupsMode: false });
  });

  test('opens documentation from the sidebar header button', async () => {
    const onOpenDocumentation = vi.fn();
    useStore.setState({
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
    });

    renderSidebar({ onOpenDocumentation });

    await userEvent.click(screen.getByRole('button', { name: 'Open documentation' }));

    expect(onOpenDocumentation).toHaveBeenCalledTimes(1);
  });

  test('disables batch delete while a folder scan is replacing the session', () => {
    const deleteVideo = makeVideo('delete-1', { status: 'delete' });
    useStore.setState({
      directory: 'D:\\Media',
      videos: [deleteVideo],
      filteredVideos: [deleteVideo],
      isScanning: true,
      stats: {
        total: 1,
        pending: 0,
        keep: 0,
        skipped: 0,
        delete: 1,
        totalSize: 2048,
        deleteSize: 2048,
      },
    });

    renderSidebar();

    expect((screen.getByRole('button', { name: /scanning/i }) as HTMLButtonElement).disabled).toBe(true);
  });

  test('renders duplicate section cleanly when videos transition from 0 to 2', () => {
    const videos = [makeVideo('a'), makeVideo('b')];
    useStore.setState({
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos: [],
      filteredVideos: [],
      stats: { ...useStore.getState().stats, total: 0, pending: 0 },
    });

    renderSidebar();
    expect(screen.queryByRole('button', { name: 'Find Duplicates' })).toBeNull();

    act(() => {
      useStore.setState({
        videos,
        filteredVideos: videos,
        stats: { ...useStore.getState().stats, total: 2, pending: 2 },
      });
    });

    expect(screen.getByRole('button', { name: 'Find Duplicates' })).toBeTruthy();
  });
});
