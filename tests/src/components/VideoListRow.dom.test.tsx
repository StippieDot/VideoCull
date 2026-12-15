// @vitest-environment jsdom

import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import VideoListRow from '../../../src/components/VideoListRow';
import { getDefaultListColumnState, resolveRenderedColumns } from '../../../src/listColumns';
import useStore from '../../../src/store';
import { makeVideo } from '../../helpers/videoFactory';

function getStoreApi() {
  return useStore as typeof useStore & {
    getInitialState: () => ReturnType<typeof useStore.getState>;
  };
}

describe('VideoListRow', () => {
  beforeEach(() => {
    const store = getStoreApi();
    store.setState(store.getInitialState(), true);
  });

  test('renders dedicated Explorer Details cells and handles inline triage, favorite, and play actions', async () => {
    const video = makeVideo('v1', {
      filename: 'Sunset.mp4',
      path: 'D:\\Media\\Trips\\Sunset.mp4',
      status: 'keep',
      date: Date.UTC(2026, 2, 15),
      durationSecs: 95,
      sizeBytes: 2 * 1024 * 1024,
      width: 1920,
      height: 1080,
      videoCodec: 'h264',
      fps: 60,
      totalBitrate: 4_500_000,
      favorite: true,
      rating: 4,
      thumbnails: ['thumb_1.jpg'],
    });
    useStore.getState().setVideos([video]);

    const colState = getDefaultListColumnState();
    colState.visible.folder = true;
    colState.visible.date = true;
    colState.visible.bitrate = true;
    colState.visible.type = true;
    const { columns, totalWidth } = resolveRenderedColumns(
      colState,
      { ratings: true, favorites: true, codecBadges: true },
      1400,
    );

    const onClick = vi.fn();
    const onPlay = vi.fn();
    const onToggleSelect = vi.fn();
    const onContextMenu = vi.fn();
    const onDragStart = vi.fn();

    render(
      <VideoListRow
        video={video}
        columns={columns}
        totalWidth={totalWidth}
        rowIndex={1}
        isSelected={false}
        isFocused={true}
        showSelectionControls={true}
        folderLabel="Trips"
        onClick={onClick}
        onPlay={onPlay}
        onToggleSelect={onToggleSelect}
        onContextMenu={onContextMenu}
        onDragStart={onDragStart}
      />,
    );

    expect(screen.getByText('Sunset.mp4')).toBeTruthy();
    expect(screen.getByText('Trips')).toBeTruthy();
    expect(screen.getByText('Keep')).toBeTruthy();
    expect(screen.getByText('1:35')).toBeTruthy();
    expect(screen.getByText('2.0 MB')).toBeTruthy();
    expect(screen.getByText('1080p')).toBeTruthy();
    expect(screen.getByText('H.264')).toBeTruthy();
    expect(screen.getByText('60fps')).toBeTruthy();
    expect(screen.getByText('4.50 Mbps')).toBeTruthy();
    expect(screen.getByText('MP4')).toBeTruthy();
    expect(document.querySelector('.list-cell-favorite .list-row-fav')).toBeTruthy();
    expect(document.querySelector('.list-cell-rating .list-row-fav')).toBeNull();
    expect(screen.getByText('4')).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Mark as Delete' }));
    expect(useStore.getState().videos[0]?.status).toBe('delete');
    expect(onClick).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Remove favorite' }));
    expect(useStore.getState().videos[0]?.favorite).toBe(false);
    expect(onClick).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Play Sunset.mp4' }));
    expect(onPlay).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Select video' }));
    expect(onToggleSelect).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();

    await userEvent.click(screen.getByText('Sunset.mp4'));
    expect(onClick).toHaveBeenCalledTimes(1);

    const row = document.querySelector('.video-list-row')!;
    expect(row.classList.contains('list-row-focused')).toBe(true);
    expect(row.classList.contains('list-row-alt')).toBe(true);
    fireEvent.dragStart(row);
    expect(onDragStart).toHaveBeenCalledTimes(1);
  });

  test('disables file drag when video is offline and renders offline subline', () => {
    const offline = makeVideo('off', { filename: 'Missing.mp4', offline: true });
    useStore.getState().setVideos([offline]);
    const onDragStart = vi.fn();
    const { columns, totalWidth } = resolveRenderedColumns(
      getDefaultListColumnState(),
      { ratings: true, favorites: true, codecBadges: true },
      1200,
    );

    render(
      <VideoListRow
        video={offline}
        columns={columns}
        totalWidth={totalWidth}
        isSelected={false}
        showSelectionControls={false}
        onClick={vi.fn()}
        onPlay={vi.fn()}
        onToggleSelect={vi.fn()}
        onContextMenu={vi.fn()}
        onDragStart={onDragStart}
      />,
    );

    expect(screen.getByText('Offline')).toBeTruthy();
    // Unrated video renders '--' in Rating cell rather than a heart icon.
    const ratingCell = document.querySelector('.list-cell-rating');
    expect(ratingCell?.textContent).toBe('--');
    expect(ratingCell?.querySelector('.list-row-fav')).toBeNull();
    const row = document.querySelector('.video-list-row')!;
    expect(row.getAttribute('draggable')).toBe('false');
    fireEvent.dragStart(row);
    expect(onDragStart).not.toHaveBeenCalled();
  });
});
