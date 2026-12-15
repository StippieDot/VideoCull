// @vitest-environment jsdom

import { beforeEach, describe, expect, test } from 'vitest';
import {
  LIST_COLUMNS_STORAGE_KEY,
  clampColumnWidth,
  getDefaultListColumnState,
  loadListColumnState,
  resolveRenderedColumns,
  saveListColumnState,
} from '../../src/listColumns';
import useStore from '../../src/store';
import { formatBitrate, formatFileType } from '../../src/utils';
import { makeVideo } from '../helpers/videoFactory';

function getStoreApi() {
  return useStore as typeof useStore & {
    getInitialState: () => ReturnType<typeof useStore.getState>;
  };
}

describe('listColumns & Details sorting', () => {
  beforeEach(() => {
    window.localStorage.clear();
    const store = getStoreApi();
    store.setState(store.getInitialState(), true);
  });

  test('formats bitrates and uppercase file types cleanly', () => {
    expect(formatBitrate(null)).toBe('--');
    expect(formatBitrate(0)).toBe('--');
    expect(formatBitrate(650_000)).toBe('650 kbps');
    expect(formatBitrate(4_250_000)).toBe('4.25 Mbps');
    expect(formatBitrate(18_400_000)).toBe('18.4 Mbps');

    expect(formatFileType(makeVideo('a', { filename: 'clip.mp4', containerFormat: 'mov,mp4,m4a' }))).toBe('MP4');
    expect(formatFileType(makeVideo('b', { filename: 'movie.mkv', containerFormat: null }))).toBe('MKV');
    expect(formatFileType(makeVideo('c', { filename: 'noext', containerFormat: 'matroska,webm' }))).toBe('MATROSKA');
    expect(formatFileType(makeVideo('d', { filename: 'noext', containerFormat: null }))).toBe('--');
  });

  test('persists, clamps, and resolves wide vs narrow column layouts', () => {
    expect(clampColumnWidth('name', 10)).toBe(150);
    expect(clampColumnWidth('name', 9999)).toBe(2400);

    const custom = getDefaultListColumnState();
    custom.visible.folder = true;
    custom.visible.fps = false;
    custom.widths.size = 115;
    saveListColumnState(custom);

    const loaded = loadListColumnState();
    expect(loaded.visible.folder).toBe(true);
    expect(loaded.visible.fps).toBe(false);
    expect(loaded.widths.size).toBe(115);

    // Locked Name column stays visible even if stored JSON tries to hide it.
    window.localStorage.setItem(LIST_COLUMNS_STORAGE_KEY, JSON.stringify({ visible: { name: false } }));
    expect(loadListColumnState().visible.name).toBe(true);

    const defaults = getDefaultListColumnState();
    expect(defaults.visible).toEqual({
      name: true,
      folder: false,
      status: true,
      date: false,
      duration: true,
      size: true,
      resolution: true,
      codec: true,
      fps: true,
      bitrate: false,
      type: false,
      favorite: true,
      rating: true,
      actions: true,
    });
    expect(defaults.widths.duration).toBeGreaterThanOrEqual(90);
    expect(defaults.widths.resolution).toBeGreaterThanOrEqual(104);

    const features = { ratings: true, favorites: true, codecBadges: true };
    const narrow = resolveRenderedColumns(defaults, features, 600);
    expect(narrow.totalWidth).toBeGreaterThan(600);
    expect(narrow.columns.find((c) => c.id === 'name')?.width).toBe(260);

    const wide = resolveRenderedColumns(defaults, features, 1800);
    expect(wide.totalWidth).toBe(1792);
    expect(wide.columns.find((c) => c.id === 'name')?.width).toBeGreaterThan(260);
    expect(wide.columns.reduce((sum, col) => sum + col.width, 0)).toBe(1792);

    const favOnly = resolveRenderedColumns(defaults, { ratings: false, favorites: true, codecBadges: true }, 900);
    expect(favOnly.columns.some((c) => c.id === 'favorite')).toBe(true);
    expect(favOnly.columns.some((c) => c.id === 'rating')).toBe(false);

    const stripped = resolveRenderedColumns(defaults, { ratings: false, favorites: false, codecBadges: false }, 900);
    expect(stripped.columns.some((c) => c.id === 'codec' || c.id === 'rating' || c.id === 'favorite')).toBe(false);
  });

  test('sorts videos by status, codec, bitrate, type, and folder, and re-sorts on metadata updates', () => {
    const videos = [
      makeVideo('1', { filename: 'z.mkv', path: 'D:\\Media\\B\\z.mkv', status: 'delete', videoCodec: 'hevc', totalBitrate: 1_000_000 }),
      makeVideo('2', { filename: 'a.mp4', path: 'D:\\Media\\A\\a.mp4', status: 'keep', videoCodec: 'av1', totalBitrate: 5_000_000 }),
      makeVideo('3', { filename: 'm.webm', path: 'D:\\Media\\C\\m.webm', status: 'pending', videoCodec: 'h264', totalBitrate: 3_000_000 }),
    ];
    useStore.getState().setGroupByFolder(false);
    useStore.getState().setVideos(videos);

    useStore.getState().setSortBy('status');
    useStore.getState().setSortOrder('asc');
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['2', '3', '1']);

    useStore.getState().setSortBy('codec');
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['2', '3', '1']);

    useStore.getState().setSortBy('bitrate');
    useStore.getState().setSortOrder('desc');
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['2', '3', '1']);

    useStore.getState().setSortBy('type');
    useStore.getState().setSortOrder('asc');
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['1', '2', '3']);

    useStore.getState().setSortBy('folder');
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['2', '1', '3']);

    // Metadata updates for the active bitrate sort re-sort filteredVideos immediately.
    useStore.getState().setSortBy('bitrate');
    useStore.getState().setSortOrder('desc');
    useStore.getState().updateVideoThumbnailsBatch([
      { videoId: '1', totalBitrate: 12_000_000 },
    ]);
    expect(useStore.getState().filteredVideos[0]?.id).toBe('1');
  });

  test('keeps independent sort and folder-grouping state per gridViewMode', () => {
    const videos = [
      makeVideo('1', { filename: 'b.mp4', sizeBytes: 100 }, 'D:\\Media\\B'),
      makeVideo('2', { filename: 'a.mp4', sizeBytes: 500 }, 'D:\\Media\\A'),
    ];
    useStore.getState().setVideos(videos);

    // Customize Grid view sort and grouping.
    useStore.getState().setSortBy('size', 'desc');
    useStore.getState().setGroupByFolder(false);
    expect(useStore.getState().filteredVideos.map((v) => v.id)).toEqual(['2', '1']);

    // Switching to List view loads List's own default state (name asc, grouped by folder).
    useStore.getState().setGridViewMode('list');
    expect(useStore.getState().sortBy).toBe('name');
    expect(useStore.getState().sortOrder).toBe('asc');
    expect(useStore.getState().groupByFolder).toBe(true);

    // Customize List view independently.
    useStore.getState().setSortBy('duration', 'desc');
    useStore.getState().setFolderSortBy('size');
    useStore.getState().setFolderSortOrder('desc');

    // Switching back to Grid restores Grid's size desc + flat list without clobbering List.
    useStore.getState().setGridViewMode('grid');
    expect(useStore.getState().sortBy).toBe('size');
    expect(useStore.getState().sortOrder).toBe('desc');
    expect(useStore.getState().groupByFolder).toBe(false);

    // Switching back to List restores List's duration desc + grouped size desc.
    useStore.getState().setGridViewMode('list');
    expect(useStore.getState().sortBy).toBe('duration');
    expect(useStore.getState().sortOrder).toBe('desc');
    expect(useStore.getState().groupByFolder).toBe(true);
    expect(useStore.getState().folderSortBy).toBe('size');
    expect(useStore.getState().folderSortOrder).toBe('desc');
  });

  test('does not fire Sort reset toast when toggling defaultGroupByFolder normalizes folder sort to name', () => {
    useStore.getState().updateSettings({ defaultGroupByFolder: false });
    useStore.getState().setSortBy('folder');
    useStore.getState().updateSettings({ defaultGroupByFolder: true });
    expect(useStore.getState().sortBy).toBe('name');
    expect(useStore.getState().toasts.some((toast) => toast.title === 'Sort reset')).toBe(false);
  });
});
