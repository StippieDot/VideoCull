// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DeleteStagingModal from '../../../src/components/DeleteStagingModal';
import useStore from '../../../src/store';
import { makeVideo } from '../../helpers/videoFactory';

function getStoreApi() {
  return useStore as typeof useStore & {
    getInitialState: () => ReturnType<typeof useStore.getState>;
  };
}

function installElectronApiMock() {
  const electronAPI = {
    platform: 'win32',
    batchDelete: vi.fn().mockResolvedValue([]),
    permanentlyDelete: vi.fn().mockResolvedValue([]),
  };
  Object.assign(window, { electronAPI });
  return electronAPI;
}

describe('DeleteStagingModal', () => {
  let electronAPI: ReturnType<typeof installElectronApiMock>;

  beforeEach(() => {
    electronAPI = installElectronApiMock();
    const store = getStoreApi();
    store.setState({
      ...store.getInitialState(),
      deleteStagingOpen: true,
    }, true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('groups marked videos by folder and supports tri-state folder checkboxes', async () => {
    const folderA1 = makeVideo('a1', {
      path: 'D:\\Media\\Trip\\clip1.mp4',
      filename: 'clip1.mp4',
      status: 'delete',
      sizeBytes: 3000,
    });
    const folderA2 = makeVideo('a2', {
      path: 'D:\\Media\\Trip\\clip2.mp4',
      filename: 'clip2.mp4',
      status: 'delete',
      sizeBytes: 2000,
    });
    const folderB1 = makeVideo('b1', {
      path: 'D:\\Media\\Work\\clip3.mp4',
      filename: 'clip3.mp4',
      status: 'delete',
      sizeBytes: 1000,
    });
    const keepVideo = makeVideo('k1', {
      path: 'D:\\Media\\Trip\\keep.mp4',
      filename: 'keep.mp4',
      status: 'keep',
      sizeBytes: 5000,
    });

    const store = getStoreApi();
    store.setState({
      videos: [folderA1, folderA2, folderB1, keepVideo],
      filteredVideos: [folderA1, folderA2, folderB1, keepVideo],
    });

    render(<DeleteStagingModal />);

    const tripCheckbox = await screen.findByRole('checkbox', { name: /include folder .*Trip/i });
    const workCheckbox = screen.getByRole('checkbox', { name: /include folder .*Work/i });
    expect(tripCheckbox.getAttribute('aria-checked')).toBe('true');
    expect(workCheckbox.getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByText('keep.mp4')).toBeNull();

    // Exclude one item in Trip -> Trip folder checkbox becomes mixed.
    await userEvent.click(screen.getByRole('checkbox', { name: 'Delete clip1.mp4' }));
    expect(tripCheckbox.getAttribute('aria-checked')).toBe('mixed');

    // Clicking mixed folder checkbox re-includes all online items in Trip.
    await userEvent.click(tripCheckbox);
    expect(tripCheckbox.getAttribute('aria-checked')).toBe('true');

    // Clicking checked folder checkbox excludes all items in Work.
    await userEvent.click(workCheckbox);
    expect(workCheckbox.getAttribute('aria-checked')).toBe('false');
    expect(screen.getByRole('button', { name: /move 2 to recycle bin/i })).toBeTruthy();
  });

  test('unmarking a single video sets status back to pending and removes it from staging', async () => {
    const v1 = makeVideo('v1', {
      path: 'D:\\Media\\Clip\\one.mp4',
      filename: 'one.mp4',
      status: 'delete',
    });
    const v2 = makeVideo('v2', {
      path: 'D:\\Media\\Clip\\two.mp4',
      filename: 'two.mp4',
      status: 'delete',
    });

    getStoreApi().setState({ videos: [v1, v2], filteredVideos: [v1, v2] });
    render(<DeleteStagingModal />);

    await userEvent.click(await screen.findByRole('button', { name: 'Unmark one.mp4' }));

    expect(useStore.getState().videos.find((v) => v.id === 'v1')?.status).toBe('pending');
    expect(screen.queryByText('one.mp4')).toBeNull();
    expect(screen.getByText('two.mp4')).toBeTruthy();
  });

  test('shows warning for offline marked videos and excludes them from batchDelete', async () => {
    const online = makeVideo('on', {
      path: 'D:\\Media\\online.mp4',
      filename: 'online.mp4',
      status: 'delete',
      offline: false,
      sizeBytes: 2048,
    });
    const offline = makeVideo('off', {
      path: 'E:\\External\\offline.mp4',
      filename: 'offline.mp4',
      status: 'delete',
      offline: true,
      sizeBytes: 4096,
    });

    electronAPI.batchDelete.mockResolvedValue([
      { path: online.path, success: true, method: 'trash' },
    ]);
    getStoreApi().setState({ videos: [online, offline], filteredVideos: [online, offline] });

    const onDeleted = vi.fn();
    render(<DeleteStagingModal onDeleted={onDeleted} />);

    expect(await screen.findByText(/1 marked video is offline/i)).toBeTruthy();
    const moveButton = screen.getByRole('button', { name: /move 1 to recycle bin/i });
    await userEvent.click(moveButton);

    await waitFor(() => {
      expect(electronAPI.batchDelete).toHaveBeenCalledWith([online.path]);
    });
    expect(useStore.getState().deleteStagingOpen).toBe(false);
    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(useStore.getState().videos.map((v) => v.id)).toEqual(['off']);
  });

  test('handles inline retry for busy files and inline permanent delete confirmation', async () => {
    const v1 = makeVideo('v1', {
      path: 'D:\\Media\\locked.mp4',
      filename: 'locked.mp4',
      status: 'delete',
      sizeBytes: 1024,
    });

    electronAPI.batchDelete
      .mockResolvedValueOnce([{ path: v1.path, success: false, method: 'trash', reason: 'in-use' }])
      .mockResolvedValueOnce([{ path: v1.path, success: false, method: 'trash', reason: 'trash-unavailable' }]);
    electronAPI.permanentlyDelete.mockResolvedValueOnce([
      { path: v1.path, success: true, method: 'permanent' },
    ]);

    getStoreApi().setState({ videos: [v1], filteredVideos: [v1] });
    render(<DeleteStagingModal />);

    await userEvent.click(await screen.findByRole('button', { name: /move 1 to recycle bin/i }));

    const retryDialog = await screen.findByRole('alertdialog', { name: 'Files in use' });
    expect(within(retryDialog).getByText(v1.path)).toBeTruthy();
    await userEvent.click(within(retryDialog).getByRole('button', { name: 'Retry' }));

    const permDialog = await screen.findByRole('alertdialog', { name: 'Recycle Bin unavailable' });
    expect(within(permDialog).getByText(v1.path)).toBeTruthy();
    await userEvent.click(within(permDialog).getByRole('button', { name: 'Delete permanently' }));

    await waitFor(() => {
      expect(electronAPI.permanentlyDelete).toHaveBeenCalledWith([v1.path]);
    });
    expect(useStore.getState().videos).toHaveLength(0);
    expect(useStore.getState().deleteStagingOpen).toBe(false);
    const toasts = useStore.getState().toasts;
    expect(toasts[toasts.length - 1]?.title).toBe('Permanently deleted');
  });

  test('scopes bulk check actions to visible filtered items and notes hidden selections', async () => {
    const v1 = makeVideo('v1', {
      path: 'D:\\Media\\alpha.mp4',
      filename: 'alpha.mp4',
      status: 'delete',
      sizeBytes: 1000,
    });
    const v2 = makeVideo('v2', {
      path: 'D:\\Media\\beta.mp4',
      filename: 'beta.mp4',
      status: 'delete',
      sizeBytes: 2000,
    });

    getStoreApi().setState({ videos: [v1, v2], filteredVideos: [v1, v2] });
    render(<DeleteStagingModal />);

    await userEvent.type(screen.getByRole('searchbox', { name: /filter marked videos/i }), 'alpha');
    expect(screen.getByText(/1 selected hidden by filter/i)).toBeTruthy();

    // Uncheck all only unchecks the visible filtered row (alpha), leaving beta selected.
    await userEvent.click(screen.getByRole('button', { name: 'Uncheck all' }));
    expect(screen.getByRole('button', { name: /move 1 to recycle bin/i })).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Include all' }));
    expect(screen.getByRole('button', { name: /move 2 to recycle bin/i })).toBeTruthy();
  });

  test('does not mutate a newly loaded session when the session closes mid-delete', async () => {
    const oldVideo = makeVideo('old', {
      path: 'D:\\Old\\clip.mp4',
      filename: 'clip.mp4',
      status: 'delete',
    });
    const newVideo = makeVideo('new', {
      path: 'D:\\Old\\clip.mp4',
      filename: 'clip.mp4',
      status: 'pending',
    });

    let resolveBatchDelete!: (results: Array<{ path: string; success: boolean; method: 'trash' }>) => void;
    electronAPI.batchDelete.mockReturnValueOnce(new Promise((resolve) => {
      resolveBatchDelete = resolve;
    }));

    getStoreApi().setState({
      directory: 'D:\\Old',
      directories: ['D:\\Old'],
      videos: [oldVideo],
      filteredVideos: [oldVideo],
    });
    render(<DeleteStagingModal />);

    await userEvent.click(await screen.findByRole('button', { name: /move 1 to recycle bin/i }));

    // Simulate closing old session and loading another session before batchDelete resolves.
    getStoreApi().setState({
      directory: 'D:\\New',
      directories: ['D:\\New'],
      videos: [newVideo],
      filteredVideos: [newVideo],
      deleteStagingOpen: false,
    });

    resolveBatchDelete([{ path: oldVideo.path, success: true, method: 'trash' }]);

    await waitFor(() => {
      expect(useStore.getState().isDeleting).toBe(false);
    });
    expect(useStore.getState().videos.map((v) => v.id)).toEqual(['new']);
  });
});
