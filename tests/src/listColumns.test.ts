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
    expect(clampColumnWidth('name', 9999)).toBe(700);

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
      rating: true,
      actions: true,
    });
    const features = { ratings: true, favorites: true, codecBadges: true };
    const narrow = resolveRenderedColumns(defaults, features, 600);
    expect(narrow.totalWidth).toBeGreaterThan(600);
    expect(narrow.columns.find((c) => c.id === 'name')?.width).toBe(260);

    const wide = resolveRenderedColumns(defaults, features, 1800);
    expect(wide.totalWidth).toBe(1792);
    expect(wide.columns.find((c) => c.id === 'name')?.width).toBe(260);

    const favOnly = resolveRenderedColumns(defaults, { ratings: false, favorites: true, codecBadges: true }, 900);
    expect(favOnly.columns.find((c) => c.id === 'rating')?.sortField).toBeUndefined();

    const stripped = resolveRenderedColumns(defaults, { ratings: false, favorites: false, codecBadges: false }, 900);
    expect(stripped.columns.some((c) => c.id === 'codec' || c.id === 'rating')).toBe(false);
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
});
