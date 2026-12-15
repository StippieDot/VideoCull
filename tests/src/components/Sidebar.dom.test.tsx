// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
    window.localStorage.clear();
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
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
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
    const runAgain = screen.getByRole('button', { name: 'Queued: Run Again' }) as HTMLButtonElement;
    expect(runAgain.disabled).toBe(false);
    await userEvent.click(runAgain);
    expect(onFindDuplicates).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: /^Clips/ }));
    expect(screen.getAllByText('Finding partial clips...')).toHaveLength(1);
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
    renderSidebar({ onCheckNearMisses });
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

  test('workspace switcher opens Duplicates and Clips without auto-scanning, and Clips hosts partial clip search', async () => {
    const onFindDuplicates = vi.fn();
    const onFindPartialClips = vi.fn();
    const videos = [makeVideo('a'), makeVideo('b')];
    useStore.setState({
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos,
      filteredVideos: videos,
      stats: { ...useStore.getState().stats, total: 2, pending: 2 },
    });
    const { unmount } = renderSidebar({ onFindDuplicates, onFindPartialClips });
    expect(screen.queryByRole('button', { name: 'Find Duplicates' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Find Partial Clips' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Clips/ })).toBeNull();

    // Switching to Duplicates via Workspace Switcher does not auto-run Find Duplicates.
    await userEvent.click(screen.getByRole('button', { name: /^Duplicates/ }));
    expect(useStore.getState()).toMatchObject({ duplicateGroupsMode: true, partialClipsMode: false });
    expect(onFindDuplicates).not.toHaveBeenCalled();
    unmount();

    useStore.setState({
      duplicateGroupsMode: false,
      partialClipsMode: false,
      settings: { ...useStore.getState().settings, duplicates: { ...useStore.getState().settings.duplicates, partialClips: 'sound' } },
    });
    renderSidebar({ onFindDuplicates, onFindPartialClips });

    // Switching to Clips via Workspace Switcher does not auto-run Find Partial Clips.
    await userEvent.click(screen.getByRole('button', { name: /^Clips/ }));
    expect(useStore.getState()).toMatchObject({ partialClipsMode: true, duplicateGroupsMode: true });
    expect(onFindPartialClips).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Find Partial Clips' }));
    expect(onFindPartialClips).toHaveBeenCalledTimes(1);

    // The similarity filter is for groups; partial clips sort by their own fields.
    act(() => {
      useStore.setState({ partialClips: [] });
    });
    expect(screen.getByRole('button', { name: /^Clips/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByText('Minimum similarity')).toBeNull();
    // The kind pills start off, which shows every entry; a pill limits the list to its kind.
    const sameSound = screen.getByRole('button', { name: /^Same sound/ });
    expect(sameSound.getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(sameSound);
    expect(useStore.getState().partialClipKinds.sameSound).toBe(true);
    await userEvent.selectOptions(screen.getByRole('combobox'), 'similarity');
    expect(useStore.getState().partialClipSortBy).toBe('similarity');
    await userEvent.click(screen.getByRole('button', { name: 'Reset duplicate filters' }));
    expect(useStore.getState().partialClipSortBy).toBe('sharedLength');
    // Switcher moves back to Duplicates and Library cleanly.
    await userEvent.click(screen.getByRole('button', { name: /^Duplicates/ }));
    expect(useStore.getState().partialClipsMode).toBe(false);
    expect(screen.getByText('Minimum similarity')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Clips/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Library/ }));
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

  test('renders workspace switcher cleanly when videos transition from 0 to 2', () => {
    const videos = [makeVideo('a'), makeVideo('b')];
    useStore.setState({
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos: [],
      filteredVideos: [],
      stats: { ...useStore.getState().stats, total: 0, pending: 0 },
    });

    renderSidebar();
    expect(screen.queryByRole('group', { name: 'Workspace' })).toBeNull();

    act(() => {
      useStore.setState({
        videos,
        filteredVideos: videos,
        stats: { ...useStore.getState().stats, total: 2, pending: 2 },
      });
    });

    expect(screen.getByRole('group', { name: 'Workspace' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Duplicates/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Find Duplicates' })).toBeNull();
  });

  test('collapses to a 48px rail with workspace switcher, quick status filters, and delete staging trigger', async () => {
    const keepVideo = makeVideo('k', { status: 'keep' });
    const deleteVideo = makeVideo('d', { status: 'delete', sizeBytes: 1024 });
    useStore.setState({
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos: [keepVideo, deleteVideo],
      filteredVideos: [keepVideo, deleteVideo],
      stats: {
        total: 2,
        pending: 0,
        keep: 1,
        skipped: 0,
        delete: 1,
        totalSize: 2048,
        deleteSize: 1024,
      },
    });

    renderSidebar();

    await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(screen.getByRole('complementary', { name: 'Collapsed sidebar' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Expand sidebar' }));

    await userEvent.click(screen.getByRole('button', { name: 'Show keep videos' }));
    expect(useStore.getState().statusFilter).toBe('keep');

    await userEvent.click(screen.getByRole('button', { name: 'Show delete videos' }));
    expect(useStore.getState().statusFilter).toBe('delete');

    await userEvent.click(screen.getByRole('button', { name: 'Show all videos' }));
    expect(useStore.getState().statusFilter).toBe('all');

    await userEvent.click(screen.getByRole('button', { name: /delete 1 video/i }));
    expect(useStore.getState().deleteStagingOpen).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Duplicates workspace' }));
    expect(useStore.getState().duplicateGroupsMode).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));
    expect(screen.queryByRole('complementary', { name: 'Collapsed sidebar' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Collapse sidebar' }));
  });

  test('hides Folder explorer toggle on flat sessions and shows it in expanded and rail views for nested folders', async () => {
    const flatVideo = makeVideo('flat', {}, 'D:\\Media');
    const onToggleFolderPane = vi.fn();
    useStore.setState({
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos: [flatVideo],
      filteredVideos: [flatVideo],
      stats: { ...useStore.getState().stats, total: 1, pending: 1 },
    });

    const makeProps = (folderPaneOpen: boolean): ComponentProps<typeof Sidebar> => ({
      onRescan: vi.fn(),
      onDirectoryPicked: vi.fn(),
      onNotify: vi.fn(),
      onOpenSettings: vi.fn(),
      onCloseSession: vi.fn(),
      onFindDuplicates: vi.fn(),
      onSwitchDuplicateMethod: vi.fn(),
      onCheckNearMisses: vi.fn(),
      onFindPartialClips: vi.fn(),
      onOpenDuplicateSettings: vi.fn(),
      onMarkShortVideos: vi.fn(),
      onOpenDocumentation: vi.fn(),
      folderPaneOpen,
      onToggleFolderPane,
      globalMute: false,
      globalMuteEnabled: false,
      globalMuteLabel: 'M',
      onToggleGlobalMute: vi.fn(),
      theme: 'dark',
      onToggleTheme: vi.fn(),
    });

    const { rerender } = renderSidebar({ folderPaneOpen: false, onToggleFolderPane });
    expect(screen.queryByRole('button', { name: 'Toggle folder explorer' })).toBeNull();

    const nestedA = makeVideo('n1', {}, 'D:\\Media\\Trip');
    const nestedB = makeVideo('n2', {}, 'D:\\Media\\Trip\\Day2');
    act(() => {
      useStore.setState({
        videos: [flatVideo, nestedA, nestedB],
        filteredVideos: [flatVideo, nestedA, nestedB],
        stats: { ...useStore.getState().stats, total: 3, pending: 3 },
      });
    });
    rerender(<Sidebar {...makeProps(false)} />);

    const expandedToggle = screen.getByRole('button', { name: 'Toggle folder explorer' });
    expect(expandedToggle.getAttribute('aria-pressed')).toBe('false');
    await userEvent.click(expandedToggle);
    expect(onToggleFolderPane).toHaveBeenCalledTimes(1);

    rerender(<Sidebar {...makeProps(true)} />);
    expect(screen.getByRole('button', { name: 'Toggle folder explorer' }).getAttribute('aria-pressed')).toBe('true');

    await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    const railToggle = screen.getByRole('button', { name: 'Toggle folder explorer' });
    expect(railToggle.getAttribute('aria-pressed')).toBe('true');
    await userEvent.click(railToggle);
    expect(onToggleFolderPane).toHaveBeenCalledTimes(2);
  });

  test('hides workspace switcher when duplicate detection is disabled in Library mode, but keeps it until leaving Duplicates or Clips', async () => {
    const videos = [makeVideo('v1'), makeVideo('v2')];
    const currentSettings = useStore.getState().settings;
    useStore.setState({
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos,
      filteredVideos: videos,
      stats: { ...useStore.getState().stats, total: 2, pending: 2 },
      duplicateGroupsMode: false,
      partialClipsMode: false,
      settings: {
        ...currentSettings,
        duplicates: { ...currentSettings.duplicates, enabled: false },
      },
    });

    renderSidebar();

    expect(screen.queryByRole('group', { name: 'Workspace' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Library/ })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(screen.queryByRole('button', { name: 'Library workspace' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }));
    act(() => {
      useStore.setState({ duplicateGroupsMode: true, partialClipsMode: false });
    });

    expect(screen.getByRole('group', { name: 'Workspace' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: /^Library/ }));
    expect(useStore.getState().duplicateGroupsMode).toBe(false);
    expect(screen.queryByRole('group', { name: 'Workspace' })).toBeNull();
  });

  test('filters by resolution buckets, keeps Duplicates pill visible without Favorites, and clears all filters including search', async () => {
    const videos = [
      makeVideo('v-4k', { width: 3840, height: 2160, duplicateGroupId: 'dup-1', compatible: true }),
      makeVideo('v-hd', { width: 1920, height: 1080, compatible: true }),
      makeVideo('v-sd', { width: 640, height: 480, compatible: true }),
    ];
    useStore.setState({
      ...useStore.getState(),
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      settings: {
        ...useStore.getState().settings,
        features: { ...useStore.getState().settings.features, favorites: false },
      },
    });
    useStore.getState().setVideos(videos);

    renderSidebar();

    // Sort and View sections no longer live in the sidebar.
    expect(screen.queryByRole('slider', { name: 'Card size' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Sort$/ })).toBeNull();

    // Duplicates pill still appears even with Favorites disabled and zero incompatible videos.
    expect(screen.getByRole('button', { name: /Duplicates/i })).toBeTruthy();

    // Resolution filter renders only present tiers with counts and supports multi-select.
    const resGroup = screen.getByRole('group', { name: 'Resolution filter' });
    expect(within(resGroup).queryByRole('button', { name: /720p/i })).toBeNull();
    await userEvent.click(within(resGroup).getByRole('button', { name: /4K\+/i }));
    await userEvent.click(within(resGroup).getByRole('button', { name: /SD/i }));
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['v-4k', 'v-sd']);

    // Search narrows the count further and Clear all filters resets search, status, folder, and resolution.
    await act(async () => {
      useStore.getState().setSearchQuery('v-4k');
      useStore.getState().setFolderFilter({ path: 'D:\\Media', includeSubfolders: true });
    });
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['v-4k']);

    await userEvent.click(screen.getByRole('button', { name: 'Clear all filters' }));
    const cleared = useStore.getState();
    expect(cleared.searchQuery).toBe('');
    expect(cleared.resolutionFilter).toEqual([]);
    expect(cleared.folderFilter).toBeNull();
    expect(cleared.filteredVideos).toHaveLength(3);
  });

  test('keeps Workspace switcher above Folder block and orders header tray controls functionally', () => {
    const videos = [makeVideo('v1'), makeVideo('v2')];
    useStore.setState({
      directory: 'D:\\Media',
      directories: ['D:\\Media'],
      videos,
      filteredVideos: videos,
      stats: { ...useStore.getState().stats, total: 2, pending: 2 },
    });

    const { container } = renderSidebar({ globalMuteEnabled: true, globalMute: true });

    const folderRegion = screen.getByRole('region', { name: 'Folder' });
    const workspaceGroup = screen.getByRole('group', { name: 'Workspace' });
    expect(Boolean(workspaceGroup.compareDocumentPosition(folderRegion) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);

    const headerButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.sidebar-header-actions button'));
    expect(headerButtons.map((btn) => btn.getAttribute('aria-label'))).toEqual([
      'Mute in-app playback',
      'Switch to light mode',
      'Open documentation',
      'Collapse sidebar',
    ]);
    expect(headerButtons[0]?.getAttribute('aria-pressed')).toBe('true');
  });

  test('formats large counts cleanly and hides the Filters summary pill when unfiltered', async () => {
    const first = makeVideo('v1', { filename: 'clip1.mp4', width: 1920, height: 1080 });
    const rest = Array.from({ length: 1200 }, (_, i) =>
      makeVideo(`m${i}`, { filename: `m${i}.mp4`, width: 1280, height: 720 }),
    );
    useStore.setState({ directory: 'D:\\Media', directories: ['D:\\Media'] });
    useStore.getState().setVideos([first, ...rest]);

    const { container } = renderSidebar();

    const formattedTotal = (1201).toLocaleString();
    expect(container.querySelector('.stat-total .stat-value')?.textContent).toBe(formattedTotal);
    expect(container.querySelector('.stat-pending .stat-value')?.textContent).toBe(formattedTotal);
    expect(screen.getByRole('button', { name: `Review ${formattedTotal} videos` })).toBeTruthy();
    expect(container.querySelector('.filter-count')).toBeNull();

    await act(async () => {
      useStore.getState().toggleResolutionFilter('1080p');
    });

    expect(container.querySelector('.filter-count')?.textContent).toBe(`1 / ${formattedTotal}`);
    expect(screen.getByRole('button', { name: 'Review 1 filtered' })).toBeTruthy();
  });

  test('toggles internal collapse state even when only onCollapsedChange is provided', async () => {
    const onCollapsedChange = vi.fn();
    renderSidebar({ onCollapsedChange });

    await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(onCollapsedChange).toHaveBeenCalledWith(true);
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeTruthy();
  });
});
