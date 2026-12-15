// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FolderTree from '../../../src/components/FolderTree';
import { buildFolderTree } from '../../../src/folderTree';
import useStore from '../../../src/store';
import { makeVideo } from '../../helpers/videoFactory';

function getStoreApi() {
  return useStore as typeof useStore & {
    getInitialState: () => ReturnType<typeof useStore.getState>;
  };
}

describe('FolderTree', () => {
  beforeEach(() => {
    const store = getStoreApi();
    store.setState(store.getInitialState(), true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('renders nothing when there are no subfolders in a single root', () => {
    const videos = [makeVideo('v1', {}, 'D:\\Media')];
    const dirs = ['D:\\Media'];
    useStore.setState({ directory: dirs[0], directories: dirs, videos, filteredVideos: videos });

    const { container } = render(<FolderTree tree={buildFolderTree(videos, dirs)} />);
    expect(container.firstChild).toBeNull();
  });

  test('starts nested subfolders collapsed, auto-expands active ancestors, and applies recursive context actions', async () => {
    const rootVid = makeVideo('r1', {}, 'D:\\Media');
    const tripVid = makeVideo('t1', {}, 'D:\\Media\\Trip');
    const dayVid = makeVideo('d1', {}, 'D:\\Media\\Trip\\Day2');
    const videos = [rootVid, tripVid, dayVid];
    const dirs = ['D:\\Media'];
    const setVideoStatusesBatch = vi.fn();

    useStore.setState({
      directory: dirs[0],
      directories: dirs,
      videos,
      filteredVideos: videos,
      stats: { total: 3, pending: 3, keep: 0, skipped: 0, delete: 0, totalSize: 300, deleteSize: 0 },
      setVideoStatusesBatch,
    });

    const tree = buildFolderTree(videos, dirs);
    const { rerender } = render(<FolderTree tree={tree} />);

    // Single root skips repeating root name, shows Root files, and starts Day2 collapsed under Trip.
    expect(screen.getByRole('button', { name: /root files/i })).toBeTruthy();
    const tripBtn = screen.getByRole('button', { name: /^trip/i });
    expect(tripBtn).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^day2/i })).toBeNull();

    // Right-clicking Trip and choosing Mark all as Keep targets both Trip and nested Day2.
    fireEvent.contextMenu(tripBtn);
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Mark all in folder as Keep' }));
    expect(setVideoStatusesBatch).toHaveBeenCalledWith(['t1', 'd1'], 'keep');

    // Setting an active filter deep inside Trip/Day2 reveals Day2 automatically.
    useStore.setState({ folderFilter: { path: 'D:\\Media\\Trip\\Day2', includeSubfolders: true } });
    rerender(<FolderTree tree={tree} />);
    const dayBtn = await screen.findByRole('button', { name: /^day2/i });
    expect(dayBtn.getAttribute('aria-pressed')).toBe('true');

    // Clicking the already-active folder clears the filter back to All folders.
    await userEvent.click(dayBtn);
    expect(useStore.getState().folderFilter).toBeNull();
  });

  test('keeps manually collapsed ancestor closed across video status updates, clears active non-recursive leaf, and opens menu via keyboard', async () => {
    const tripVid = makeVideo('t1', { status: 'pending' }, 'D:\\Media\\Trip');
    const dayVid = makeVideo('d1', { status: 'pending' }, 'D:\\Media\\Trip\\Day2');
    const dirs = ['D:\\Media'];
    const videos = [tripVid, dayVid];

    useStore.setState({
      directory: dirs[0],
      directories: dirs,
      videos,
      filteredVideos: videos,
      stats: { total: 2, pending: 2, keep: 0, skipped: 0, delete: 0, totalSize: 200, deleteSize: 0 },
      folderFilter: { path: 'D:\\Media\\Trip\\Day2', includeSubfolders: false },
    });

    const initialTree = buildFolderTree(videos, dirs);
    const { rerender } = render(<FolderTree tree={initialTree} />);

    // Auto-expanded ancestor Trip makes Day2 visible; collapse Trip manually.
    expect(screen.getByRole('button', { name: /^day2/i })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Collapse Trip' }));
    expect(screen.queryByRole('button', { name: /^day2/i })).toBeNull();

    // Updating video status rebuilds tree, but Trip must stay collapsed.
    const updatedVideos = [{ ...tripVid, status: 'keep' as const }, dayVid];
    rerender(<FolderTree tree={buildFolderTree(updatedVideos, dirs)} />);
    expect(screen.queryByRole('button', { name: /^day2/i })).toBeNull();

    // Re-expand Trip, press Shift+F10 on Day2 to verify keyboard context menu, then click active non-recursive Day2 to clear filter.
    await userEvent.click(screen.getByRole('button', { name: 'Expand Trip' }));
    const dayBtn = screen.getByRole('button', { name: /^day2/i });
    expect(dayBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.keyDown(dayBtn, { key: 'F10', shiftKey: true });
    expect(await screen.findByRole('menuitem', { name: 'Review this folder' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });

    await userEvent.click(dayBtn);
    expect(useStore.getState().folderFilter).toBeNull();
  });

  test('filters folders via search and Pending only, supports Collapse all and Close explorer', async () => {
    const tripVid = makeVideo('t1', { status: 'keep' }, 'D:\\Media\\Trip');
    const dayVid = makeVideo('d1', { status: 'pending' }, 'D:\\Media\\Trip\\Day2');
    const doneVid = makeVideo('w1', { status: 'keep' }, 'D:\\Media\\Work');
    const dirs = ['D:\\Media'];
    const videos = [tripVid, dayVid, doneVid];
    const onClose = vi.fn();

    useStore.setState({
      directory: dirs[0],
      directories: dirs,
      videos,
      filteredVideos: videos,
      stats: { total: 3, pending: 1, keep: 2, skipped: 0, delete: 0, totalSize: 300, deleteSize: 0 },
    });

    render(<FolderTree tree={buildFolderTree(videos, dirs)} onClose={onClose} />);

    // Search auto-expands matching descendants and restores manual collapsed state when cleared.
    const searchInput = screen.getByRole('textbox', { name: 'Filter folders' });
    await userEvent.type(searchInput, 'day2');
    expect(screen.getByRole('button', { name: /^day2/i })).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Clear folder search' }));
    expect(screen.queryByRole('button', { name: /^day2/i })).toBeNull();

    // Expanding manually enables Collapse all, which collapses back to top-level nodes.
    await userEvent.click(screen.getByRole('button', { name: 'Expand Trip' }));
    expect(screen.getByRole('button', { name: /^day2/i })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Collapse all folders' }));
    expect(screen.queryByRole('button', { name: /^day2/i })).toBeNull();

    // Pending only hides fully reviewed folders (Work) and shows empty-state reset when searching a hidden folder.
    await userEvent.click(screen.getByRole('button', { name: 'Pending only' }));
    expect(screen.queryByRole('button', { name: /^work/i })).toBeNull();
    expect(screen.getByRole('button', { name: /^trip/i })).toBeTruthy();

    await userEvent.type(searchInput, 'work');
    expect(screen.getByText(/no folders match/i)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByRole('button', { name: /^work/i })).toBeTruthy();

    // Close button invokes onClose.
    await userEvent.click(screen.getByRole('button', { name: 'Close folder explorer' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
